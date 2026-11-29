/**
 * The cache's HTTP face: the routes of turbo's Remote Cache API v8 that turbo calls, behind one bearer token.
 *
 * **Details**
 *
 * The server holds only the SHA-256 of the token, as lowercase hex. It hashes the token a request shows and compares the two hashes in constant time,
 * so the token itself is never stored and the time a refusal takes says nothing about how close a guess was. Every route needs the token. The routes,
 * as `crates/turborepo-api-client/src/lib.rs` in vercel/turborepo calls them:
 *
 * - `GET`, `HEAD` and `PUT /v8/artifacts/:hash`, with the team in the query as `teamId` or `slug`. A `PUT` keeps the body and the four `x-artifact-*`
 *   headers, and a `GET` or `HEAD` gives the headers back.
 * - `POST /v8/artifacts`, the batch query: `{ hashes }` in, each hash mapped to `{ taskDurationMs, sha?, dirtyHash? }` or `null` out, as turbo's `ArtifactQueryHit` reads it.
 * - `POST /v8/artifacts/events`, turbo's hit and miss events, taken and dropped.
 * - `GET /v8/artifacts/status`, always `enabled`.
 *
 * A missing or wrong token is 401, a hash, team or header that cannot be kept is 400, an artifact not kept is 404, and a store that fails is 500.
 */
import { Effect, Option, Schema } from "effect";
import type * as Digest from "effect/crypto/Digest";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { Artifacts, Hash, Meta, Team } from "./Artifacts.ts";
import type { Key, StoreFailed } from "./Artifacts.ts";
import { matches } from "./internal/token.ts";

/** The four headers turbo sends beside an artifact, by the key the store keeps each under. */
const HEADERS = {
  duration: "x-artifact-duration",
  tag: "x-artifact-tag",
  sha: "x-artifact-sha",
  dirtyHash: "x-artifact-dirty-hash",
} as const;

const KEYS = ["duration", "tag", "sha", "dirtyHash"] as const;

/** One hit of the batch query: the task's duration, and its commit and dirty hash when they were sent. */
interface Hit {
  readonly taskDurationMs: number;
  readonly sha?: string;
  readonly dirtyHash?: string;
}

/** The batch query's body. */
const Query = Schema.Struct({ hashes: Schema.Array(Schema.String) });

const refused = (status: number) => Effect.succeed(HttpServerResponse.empty({ status }));

const decodeTeam = Schema.decodeUnknownOption(Team);

const decodeHash = Schema.decodeUnknownOption(Hash);

const decodeMeta = Schema.decodeUnknownOption(Meta);

/** The team a request names: `teamId` when it sends one, else `slug`. */
const readTeam = (url: URL) => decodeTeam(url.searchParams.get("teamId") ?? url.searchParams.get("slug") ?? undefined);

/** What a PUT sends beside its body, read from its headers. */
const readMeta = (headers: HttpServerRequest.HttpServerRequest["headers"]) =>
  decodeMeta(
    Object.fromEntries(
      KEYS.flatMap((key) => (headers[HEADERS[key]] === undefined ? [] : [[key, headers[HEADERS[key]]]])),
    ),
  );

const metaHeaders = (meta: Meta): Record<string, string> =>
  Object.fromEntries(KEYS.flatMap((key) => (meta[key] === undefined ? [] : [[HEADERS[key], meta[key]]])));

/** One artifact's route. */
const artifact = Effect.fnUntraced(function* (
  request: HttpServerRequest.HttpServerRequest,
  key: Key,
): Effect.fn.Return<HttpServerResponse.HttpServerResponse, StoreFailed, Artifacts> {
  const store = yield* Artifacts;

  if (request.method === "PUT") {
    const meta = readMeta(request.headers);

    if (Option.isNone(meta)) {
      return yield* refused(400);
    }

    const body = yield* Effect.option(request.arrayBuffer);

    if (Option.isNone(body)) {
      return yield* refused(400);
    }

    yield* store.put(key, { bytes: new Uint8Array(body.value), meta: meta.value });

    return HttpServerResponse.jsonUnsafe({ urls: [`${key.team}/${key.hash}`] }, { status: 202 });
  }

  if (request.method === "HEAD") {
    const found = yield* store.head(key);

    return Option.match(found, {
      onNone: () => HttpServerResponse.empty({ status: 404 }),
      onSome: (meta) => HttpServerResponse.empty({ status: 200, headers: metaHeaders(meta) }),
    });
  }

  if (request.method === "GET") {
    const found = yield* store.get(key);

    return Option.match(found, {
      onNone: () => HttpServerResponse.empty({ status: 404 }),
      onSome: (kept) =>
        HttpServerResponse.uint8Array(kept.bytes, {
          contentType: "application/octet-stream",
          headers: metaHeaders(kept.meta),
        }),
    });
  }

  return yield* refused(405);
});

/** The batch query: a hit with its duration for each kept hash, `null` for each other. */
const query = Effect.fnUntraced(function* (
  request: HttpServerRequest.HttpServerRequest,
  team: Team,
): Effect.fn.Return<HttpServerResponse.HttpServerResponse, StoreFailed, Artifacts> {
  const store = yield* Artifacts;

  const body = yield* Effect.option(HttpServerRequest.schemaBodyJson(Query)).pipe(
    Effect.provideService(HttpServerRequest.HttpServerRequest, request),
  );

  if (Option.isNone(body)) {
    return yield* refused(400);
  }

  const hits: Record<string, Hit | null> = {};

  for (const named of body.value.hashes) {
    const hash = decodeHash(named);
    const meta = Option.isSome(hash) ? yield* store.head({ team, hash: hash.value }) : Option.none();

    hits[named] = Option.match(meta, {
      onNone: () => null,
      onSome: (found) => ({
        taskDurationMs: Number(found.duration ?? "0"),
        ...(found.sha === undefined ? {} : { sha: found.sha }),
        ...(found.dirtyHash === undefined ? {} : { dirtyHash: found.dirtyHash }),
      }),
    });
  }

  return HttpServerResponse.jsonUnsafe(hits);
});

/** A request that showed the token, by its route. */
const route = Effect.fnUntraced(function* (
  request: HttpServerRequest.HttpServerRequest,
  url: URL,
): Effect.fn.Return<HttpServerResponse.HttpServerResponse, StoreFailed, Artifacts> {
  const path = url.pathname;

  if (path === "/v8/artifacts/status") {
    return request.method === "GET" ? HttpServerResponse.jsonUnsafe({ status: "enabled" }) : yield* refused(405);
  }

  if (path === "/v8/artifacts/events") {
    return request.method === "POST" ? HttpServerResponse.empty({ status: 200 }) : yield* refused(405);
  }

  if (path !== "/v8/artifacts" && !path.startsWith("/v8/artifacts/")) {
    return yield* refused(404);
  }

  const team = readTeam(url);

  if (Option.isNone(team)) {
    return yield* refused(400);
  }

  if (path === "/v8/artifacts") {
    return request.method === "POST" ? yield* query(request, team.value) : yield* refused(405);
  }

  const hash = decodeHash(path.slice("/v8/artifacts/".length));

  if (Option.isNone(hash)) {
    return yield* refused(400);
  }

  return yield* artifact(request, { team: team.value, hash: hash.value });
});

/**
 * The server for a token whose SHA-256, as hex, is `tokenHash`. It answers every request, a failing store included.
 *
 * @category server
 */
export const serve = (
  tokenHash: string,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest | Artifacts | Digest.Digest
> =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const presented = /^Bearer (\S+)$/u.exec(request.headers.authorization ?? "")?.[1];

    if (presented === undefined || !(yield* matches(presented, tokenHash))) {
      return yield* refused(401);
    }

    const url = HttpServerRequest.toURL(request);

    if (Option.isNone(url)) {
      return yield* refused(400);
    }

    return yield* route(request, url.value);
  }).pipe(
    Effect.catchTag("StoreFailed", (failed) =>
      Effect.as(Effect.logError("the artifact store failed", failed), HttpServerResponse.empty({ status: 500 })),
    ),
  );
