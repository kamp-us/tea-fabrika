/**
 * The cache's HTTP face: the routes of turbo's Remote Cache API v8 that turbo calls, behind one bearer token, with each artifact kept in an R2
 * bucket.
 *
 * **Details**
 *
 * The routes, as `crates/turborepo-api-client/src/lib.rs` in vercel/turborepo calls them:
 *
 * - `GET`, `HEAD` and `PUT /v8/artifacts/:hash`, with the team in the query as `teamId` or `slug`. A `PUT` keeps the body and the four
 *   `x-artifact-*` headers, and a `GET` or `HEAD` gives the headers back.
 * - `POST /v8/artifacts`, the batch query: `{ hashes }` in, each hash mapped to `{ taskDurationMs, sha?, dirtyHash? }` or `null` out.
 * - `POST /v8/artifacts/events`, turbo's hit and miss events, taken and dropped.
 * - `GET /v8/artifacts/status`, always `enabled`.
 *
 * The server holds only the SHA-256 of the token. It hashes the token a request shows and compares the two in constant time. A missing or wrong
 * token is 401, a hash, team, header or body that cannot be read is 400, anything else that is no route or no kept artifact is 404, and a bucket
 * that fails is 500. An artifact is one object keyed `<team>/<hash>`, with its headers as the object's custom metadata.
 */
import { Effect, Option, Result, Schema } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as Hex from "effect/encoding/Hex";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

/**
 * What R2 answers for an object it holds, as far as the server reads it.
 *
 * @category models
 */
interface Held {
  readonly customMetadata?: Record<string, string> | undefined;
}

/**
 * An object R2 holds, with its bytes.
 *
 * @category models
 */
interface HeldBody extends Held {
  readonly bytes: () => Effect.Effect<Uint8Array, unknown>;
}

/**
 * The three bucket calls the server makes, each needing `R`. Alchemy's `Cloudflare.R2.ReadWriteBucketClient` is one, with `R` its runtime.
 *
 * @category models
 */
export interface Bucket<R> {
  readonly put: (
    key: string,
    value: Uint8Array,
    options: {
      readonly httpMetadata: { readonly contentType: string };
      readonly customMetadata: Record<string, string>;
    },
  ) => Effect.Effect<unknown, unknown, R>;
  readonly get: (key: string) => Effect.Effect<HeldBody | null, unknown, R>;
  readonly head: (key: string) => Effect.Effect<Held | null, unknown, R>;
}

/** A team: turbo's `teamId` when it sends one, else its `slug`. A hash: letters and digits. Neither can hold `/`, `.` or `%`. */
const TEAM = /^[A-Za-z0-9_-]{1,128}$/u;

const HASH = /^[A-Za-z0-9]{1,128}$/u;

/** The four headers turbo sends beside an artifact, each with what a value may be. */
const HEADERS = [
  { name: "x-artifact-duration", valid: /^\d{1,15}$/u },
  { name: "x-artifact-tag", valid: /^[\x21-\x7e]{1,512}$/u },
  { name: "x-artifact-sha", valid: /^[\x21-\x7e]{1,512}$/u },
  { name: "x-artifact-dirty-hash", valid: /^[\x21-\x7e]{1,512}$/u },
] as const;

/** The batch query's body. */
const Query = Schema.Struct({ hashes: Schema.Array(Schema.String) });

const status = (code: number) => HttpServerResponse.empty({ status: code });

/** The headers kept beside an artifact, as they were sent. A value R2 gives back that no PUT could have sent is dropped. */
const kept = (held: Held): Record<string, string> =>
  Object.fromEntries(
    HEADERS.flatMap(({ name, valid }) => {
      const value = held.customMetadata?.[name];

      return value !== undefined && valid.test(value) ? [[name, value]] : [];
    }),
  );

/** Whether `shown` hashes to `tokenHash`, the SHA-256 of the token as hex. A stored hash that is not 64 hex characters lets nothing in. */
const matches = Effect.fnUntraced(function* (shown: string, tokenHash: string) {
  const digest = yield* Digest.Digest;
  const hashed = yield* digest.digest(Digest.sha256, new TextEncoder().encode(shown));
  const stored = Hex.decode(tokenHash);

  return Result.isSuccess(stored) && Mac.timingSafeEqual(hashed, stored.success);
});

/**
 * The server for a token whose SHA-256, as hex, is `tokenHash`, keeping artifacts in `bucket`. It answers every request, a failing bucket included.
 *
 * @category server
 */
export const serve = <R>(
  tokenHash: string,
  bucket: Bucket<R>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest | Digest.Digest | R
> =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const shown = /^Bearer (\S+)$/u.exec(request.headers.authorization ?? "")?.[1];

    if (shown === undefined || !(yield* matches(shown, tokenHash))) {
      return status(401);
    }

    const url = Option.getOrUndefined(HttpServerRequest.toURL(request));

    if (url === undefined) {
      return status(400);
    }

    const { method } = request;
    const path = url.pathname;

    if (method === "GET" && path === "/v8/artifacts/status") {
      return HttpServerResponse.jsonUnsafe({ status: "enabled" });
    }

    if (method === "POST" && path === "/v8/artifacts/events") {
      return status(200);
    }

    const isQuery = method === "POST" && path === "/v8/artifacts";
    const hash = path.startsWith("/v8/artifacts/")
      ? path.slice("/v8/artifacts/".length)
      : undefined;
    const isArtifact =
      hash !== undefined && (method === "GET" || method === "HEAD" || method === "PUT");

    if (!isQuery && !isArtifact) {
      return status(404);
    }

    const team = url.searchParams.get("teamId") ?? url.searchParams.get("slug") ?? "";

    if (!TEAM.test(team)) {
      return status(400);
    }

    if (isQuery) {
      const body = yield* Effect.option(HttpServerRequest.schemaBodyJson(Query));

      if (Option.isNone(body)) {
        return status(400);
      }

      const hits: Record<
        string,
        { taskDurationMs: number; sha?: string; dirtyHash?: string } | null
      > = {};

      for (const one of body.value.hashes) {
        const held = HASH.test(one) ? yield* bucket.head(`${team}/${one}`) : null;
        const headers = held === null ? undefined : kept(held);

        hits[one] =
          headers === undefined
            ? null
            : {
                taskDurationMs: Number(headers["x-artifact-duration"] ?? "0"),
                ...(headers["x-artifact-sha"] === undefined
                  ? {}
                  : { sha: headers["x-artifact-sha"] }),
                ...(headers["x-artifact-dirty-hash"] === undefined
                  ? {}
                  : { dirtyHash: headers["x-artifact-dirty-hash"] }),
              };
      }

      return HttpServerResponse.jsonUnsafe(hits);
    }

    if (!HASH.test(hash ?? "")) {
      return status(400);
    }

    const key = `${team}/${hash}`;

    if (method === "PUT") {
      const sent = HEADERS.flatMap(({ name }) => {
        const value = request.headers[name];

        return value === undefined ? [] : [[name, value] as const];
      });

      if (
        sent.some(
          ([name, value]) => !HEADERS.some((one) => one.name === name && one.valid.test(value)),
        )
      ) {
        return status(400);
      }

      const body = yield* Effect.option(request.arrayBuffer);

      if (Option.isNone(body)) {
        return status(400);
      }

      yield* bucket.put(key, new Uint8Array(body.value), {
        httpMetadata: { contentType: "application/octet-stream" },
        customMetadata: Object.fromEntries(sent),
      });

      return HttpServerResponse.jsonUnsafe({ urls: [key] }, { status: 202 });
    }

    if (method === "HEAD") {
      const held = yield* bucket.head(key);

      return held === null
        ? status(404)
        : HttpServerResponse.empty({ status: 200, headers: kept(held) });
    }

    const held = yield* bucket.get(key);

    if (held === null) {
      return status(404);
    }

    return HttpServerResponse.uint8Array(yield* held.bytes(), {
      contentType: "application/octet-stream",
      headers: kept(held),
    });
  }).pipe(
    Effect.catch((cause) =>
      Effect.as(Effect.logError("the artifact bucket failed", cause), status(500)),
    ),
  );
