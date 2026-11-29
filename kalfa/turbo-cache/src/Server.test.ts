// T1 to T6, the laws of the cache's HTTP face: what turbo's Remote Cache API v8 client (crates/turborepo-api-client in vercel/turborepo) sends, answered
// by `serve` on the memory store (`@kalfa/turbo-cache/memory`), and in T2 on the R2 store over a bucket stand-in too. Each case runs on a store of its own and goes in and out as web requests and responses,
// the shape the Worker hands `serve`, so every pull request runs them with no workerd. Every generator is an Effect Arbitrary. Each case tries every class
// its law names (each refusal, each route, each metadata header present and absent), so every class is reached in every run.
import { createHash } from "node:crypto";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Array as Arr, Effect, Schema } from "effect";
import type { Layer } from "effect";
import * as Digest from "effect/crypto/Digest";
import { HttpClientRequest, HttpClientResponse, HttpServerRequest, HttpServerResponse } from "effect/http";
import type { Artifacts } from "./Artifacts.ts";
import * as MemoryBucket from "./cloudflare/MemoryBucket.test-support.ts";
import * as R2Artifacts from "./cloudflare/R2Artifacts.ts";
import * as MemoryArtifacts from "./MemoryArtifacts.ts";
import { serve } from "./Server.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
const SEED = 2497;

const ORIGIN = "https://cache.invalid";

// ---- generators

/** A whole number from `minimum` to `maximum`. */
const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum }))).pipe(Arbitrary.map((n) => n + 0));

/** One of the choices. */
const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

/** A text of `min` to `max` characters, each from `alphabet`. */
const text = (alphabet: string, min: number, max: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(alphabet.split("")), { minLength: min, maxLength: max }).pipe(
    Arbitrary.map((chars) => chars.join("")),
  );

const HEX = "0123456789abcdef";

/** What a header may carry as it is: a token, or the tag turbo signs an artifact with (base64). */
const HEADER_SAFE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._~+/=-";

/** The server's token. It starts with `t`, so `other` below, which starts with `o`, is never it. */
const token = text(HEADER_SAFE, 15, 63).pipe(Arbitrary.map((rest) => `t${rest}`));

const other = text(HEADER_SAFE, 15, 63).pipe(Arbitrary.map((rest) => `o${rest}`));

/** A task hash as turbo writes one: 16 to 32 hex characters. */
const hash = text(HEX, 16, 32);

/** A team as turbo sends it: `teamId` when it starts with `team_`, else `slug`. Both forms are drawn; `lead` keeps two drawn teams apart. */
interface Team {
  readonly query: string;
  readonly name: string;
}

const team = (lead: string): Arbitrary.Arbitrary<Team> =>
  Arbitrary.all({
    form: pick(["teamId", "slug"] as const),
    rest: text("abcdefghijklmnopqrstuvwxyz0123456789-", 0, 23),
  }).pipe(
    Arbitrary.map(({ form, rest }) =>
      form === "teamId"
        ? { query: `teamId=team_${lead}${rest}`, name: `team_${lead}${rest}` }
        : { query: `slug=${lead}${rest}`, name: `${lead}${rest}` },
    ),
  );

/** What a PUT may carry besides the body. Each case sends a random half of the four and checks all four, present and absent. */
interface Meta {
  readonly duration?: string;
  readonly tag?: string;
  readonly sha?: string;
  readonly dirtyHash?: string;
}

const HEADERS = {
  duration: "x-artifact-duration",
  tag: "x-artifact-tag",
  sha: "x-artifact-sha",
  dirtyHash: "x-artifact-dirty-hash",
} as const;

type Key = keyof typeof HEADERS;

const KEYS: ReadonlyArray<Key> = ["duration", "tag", "sha", "dirtyHash"];

const maybe = <A>(value: Arbitrary.Arbitrary<A>) =>
  Arbitrary.all({ present: pick([true, false]), value }).pipe(
    Arbitrary.map(({ present, value }) => (present ? value : undefined)),
  );

const meta: Arbitrary.Arbitrary<Meta> = Arbitrary.all({
  duration: maybe(between(0, 10_000_000).pipe(Arbitrary.map(String))),
  tag: maybe(text(HEADER_SAFE, 1, 88)),
  sha: maybe(text(HEX, 40, 40)),
  dirtyHash: maybe(text(HEX, 16, 16)),
}).pipe(
  Arbitrary.map(({ duration, tag, sha, dirtyHash }): Meta => ({
    ...(duration === undefined ? {} : { duration }),
    ...(tag === undefined ? {} : { tag }),
    ...(sha === undefined ? {} : { sha }),
    ...(dirtyHash === undefined ? {} : { dirtyHash }),
  })),
);

const metaHeaders = (sent: Meta): Record<string, string> =>
  Object.fromEntries(KEYS.flatMap((key) => (sent[key] === undefined ? [] : [[HEADERS[key], sent[key]]])));

/** An artifact's body: any bytes, the empty body among them. */
const body = Arbitrary.array(between(0, 255), { minLength: 0, maxLength: 2048 }).pipe(
  Arbitrary.map((bytes) => Uint8Array.from(bytes)),
);

// ---- the client

/** One answer of `serve`, as the web response a client reads. */
interface Answer {
  readonly status: number;
  readonly headers: Headers;
  readonly bytes: Uint8Array;
}

interface Send {
  /** The Authorization header as sent: the server's token as `Bearer` when left out, none when `null`. */
  readonly auth?: string | null;
  readonly headers?: Record<string, string>;
  readonly body?: Uint8Array<ArrayBuffer> | string;
}

/** The SHA-256 of a token as lowercase hex: all the server holds of it. */
const sha256 = (secret: string) => createHash("sha256").update(secret).digest("hex");

/** A client of one server, which holds only the hash of the token `secret`. The client sends `secret` unless told otherwise. */
const client = (secret: string) => {
  const handler = serve(sha256(secret));

  const send = Effect.fnUntraced(function* (method: string, path: string, init: Send = {}) {
    const headers = new Headers(init.headers);
    const auth = init.auth === undefined ? `Bearer ${secret}` : init.auth;

    if (auth !== null) {
      headers.set("authorization", auth);
    }

    const request = new Request(`${ORIGIN}${path}`, { method, headers, body: init.body ?? null });

    const response = yield* Effect.provideService(
      handler,
      HttpServerRequest.HttpServerRequest,
      HttpServerRequest.fromWeb(request),
    );

    const web = HttpServerResponse.toWeb(response, { withoutBody: method === "HEAD" });
    const read = HttpClientResponse.fromWeb(HttpClientRequest.get(`${ORIGIN}${path}`), web);
    const bytes = new Uint8Array(yield* Effect.orDie(read.arrayBuffer));

    return { status: web.status, headers: web.headers, bytes } satisfies Answer;
  });

  const artifact = (at: Team, task: string) => `/v8/artifacts/${task}?${at.query}`;

  return { send, artifact };
};

/** The status body as turbo reads it. */
const Status = Schema.fromJsonString(Schema.Struct({ status: Schema.String }));

/** The batch query's answer as turbo reads it: each hash to a hit or `null`. */
const Hits = Schema.fromJsonString(
  Schema.Record(
    Schema.String,
    Schema.NullOr(
      Schema.Struct({
        taskDurationMs: Schema.Finite,
        sha: Schema.optionalKey(Schema.String),
        dirtyHash: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
);

/** An answer's body read with `schema`. */
const decodeBody = <S extends Schema.Decoder<unknown>>(schema: S, answer: Answer): S["Type"] =>
  Schema.decodeUnknownSync(schema)(new TextDecoder().decode(answer.bytes));

/** The two stores the laws run on: each a fresh, empty one per call. The R2 store runs on a bucket stand-in. */
interface Store {
  readonly id: string;
  readonly layer: () => Layer.Layer<Artifacts>;
}

const MEMORY: Store = { id: "memory store", layer: () => MemoryArtifacts.layer };

const R2: Store = { id: "R2 store", layer: () => R2Artifacts.layer(MemoryBucket.bucket()) };

const STORES: ReadonlyArray<Store> = [MEMORY, R2];

/** A case on a store of its own, the memory store unless named. */
const fresh = <A, E>(effect: Effect.Effect<A, E, MemoryArtifacts.Requires>, store: Store = MEMORY) =>
  effect.pipe(Effect.provide(store.layer()), Effect.provide(Digest.layerWebCrypto));

const taken = (answer: Answer) => answer.status >= 200 && answer.status < 300;

// ---- the laws

/** Every way a request can fail to show the server's token. Each case tries all of them on every route. */
const refusals = (secret: string, wrong: string) => [
  { id: "no header", auth: null },
  { id: "another token", auth: `Bearer ${wrong}` },
  { id: "the token with one more character", auth: `Bearer ${secret}x` },
  { id: "the token less its last character", auth: `Bearer ${secret.slice(0, -1)}` },
  { id: "another scheme", auth: `Basic ${secret}` },
  { id: "the bare token", auth: secret },
  { id: "an empty bearer", auth: "Bearer " },
];

// T1. Plant: skip the hash comparison; take any scheme before the token; compare the token itself to the stored hash; drop the length check in the
// comparison (a stored hash cut short then lets tokens in); compare only the first character.
it.effect.prop(
  "T1 property: a request that does not show the token whose hash the server holds as `Bearer <token>` is refused with 401 on every v8 route, and a refused PUT keeps nothing",
  { secret: token, wrong: other, at: team("a"), task: hash, bytes: body },
  ({ secret, wrong, at, task, bytes }) =>
    fresh(
      Effect.gen(function* () {
        const { send, artifact } = client(secret);

        const routes = [
          { method: "GET", path: artifact(at, task) },
          { method: "HEAD", path: artifact(at, task) },
          { method: "PUT", path: artifact(at, task), body: bytes },
          { method: "POST", path: `/v8/artifacts?${at.query}`, body: JSON.stringify({ hashes: [task] }) },
          { method: "POST", path: `/v8/artifacts/events?${at.query}`, body: "[]" },
          { method: "GET", path: `/v8/artifacts/status?${at.query}` },
        ];

        // The stored hash itself is no token.
        const wrongs = [...refusals(secret, wrong), { id: "the stored hash", auth: `Bearer ${sha256(secret)}` }];

        for (const refusal of wrongs) {
          for (const route of routes) {
            const answer = yield* send(route.method, route.path, {
              auth: refusal.auth,
              ...(route.body === undefined ? {} : { body: route.body }),
            });

            expect(answer.status, `${refusal.id}: ${route.method} ${route.path} is refused`).toBe(401);
          }
        }

        // A server whose stored hash is cut short (an empty or half-pasted secret) lets no token in, not the token, not its hash, not an empty one.
        const full = sha256(secret);

        for (const cut of [full.slice(0, 0), full.slice(0, 1), full.slice(0, 32), full.slice(0, 63)]) {
          const broken = serve(cut);

          for (const shown of [secret, cut, full, ""]) {
            const request = new Request(`${ORIGIN}${artifact(at, task)}`, {
              headers: { authorization: `Bearer ${shown}` },
            });

            const response = yield* Effect.provideService(
              broken,
              HttpServerRequest.HttpServerRequest,
              HttpServerRequest.fromWeb(request),
            );

            expect(
              response.status,
              `a stored hash of ${cut.length} characters lets in a token of ${shown.length}`,
            ).toBe(401);
          }
        }

        // The right token finds nothing: no refused PUT was kept.
        expect((yield* send("GET", artifact(at, task))).status, "a refused PUT kept nothing").toBe(404);
        // And the right token is let in on every route, so each refusal above is the header's.
        expect((yield* send("GET", `/v8/artifacts/status?${at.query}`)).status, "status lets the token in").toBe(200);
        expect(taken(yield* send("PUT", artifact(at, task), { body: bytes })), "PUT lets the token in").toBe(true);
        expect((yield* send("GET", artifact(at, task))).status, "GET lets the token in").toBe(200);
        expect((yield* send("HEAD", artifact(at, task))).status, "HEAD lets the token in").toBe(200);
      }),
    ),
  { arbitrary: { runs: 60, seed: SEED } },
);

// T2. Plant: drop the dirty hash header; key by hash alone in the memory store, and in the R2 store, so two teams share an artifact; read the team
// from `slug` only; answer HEAD with no headers; drop the R2 store's custom metadata.
it.effect.prop(
  "T2 property: on the memory store and on the R2 store alike, a PUT then a GET under the same team and hash gives back the same bytes and each of duration, tag, sha and dirty hash exactly when it was sent; HEAD answers the same headers with no body; another team does not see it",
  { secret: token, at: team("a"), elsewhere: team("e"), task: hash, bytes: body, sent: meta, laterBytes: body },
  ({ secret, at, elsewhere, task, bytes, sent, laterBytes }) =>
    Effect.forEach(
      STORES,
      (store) =>
        fresh(
          Effect.gen(function* () {
            const { send, artifact } = client(secret);
            const later = `${task}0`;

            const put = yield* send("PUT", artifact(at, task), {
              headers: { "content-type": "application/octet-stream", ...metaHeaders(sent) },
              body: bytes,
            });

            expect(taken(put), `${store.id}: the PUT is taken`).toBe(true);

            // A second artifact under the same team, so a GET that answers with the last PUT is seen.
            yield* send("PUT", artifact(at, later), { body: laterBytes });

            const got = yield* send("GET", artifact(at, task));
            expect(got.status, store.id).toBe(200);
            expect([...got.bytes], `${store.id}: the same bytes come back`).toEqual([...bytes]);

            const head = yield* send("HEAD", artifact(at, task));
            expect(head.status, store.id).toBe(200);
            expect(head.bytes.length, `${store.id}: HEAD has no body`).toBe(0);

            for (const key of KEYS) {
              const value = sent[key] ?? null;

              expect(got.headers.get(HEADERS[key]), `${store.id}: GET ${HEADERS[key]}`).toBe(value);
              expect(head.headers.get(HEADERS[key]), `${store.id}: HEAD ${HEADERS[key]}`).toBe(value);
            }

            expect(
              (yield* send("GET", artifact(elsewhere, task))).status,
              `${store.id}: another team does not see it`,
            ).toBe(404);
            expect(
              (yield* send("HEAD", artifact(elsewhere, task))).status,
              `${store.id}: another team does not see it`,
            ).toBe(404);
          }),
          store,
        ),
      { concurrency: 1, discard: true },
    ),
  { arbitrary: { runs: 100, seed: SEED } },
);

// T3. Plant: answer a missing artifact with 200 and an empty body; answer the batch query with a hit for every hash; answer every hit with duration 0;
// leave sha out of a hit; leave the dirty hash out of a hit.
it.effect.prop(
  "T3 property: an artifact never put is 404 on GET and HEAD, and the batch query answers null for it and, for each that was put, a hit with its duration in milliseconds and its sha and dirty hash exactly when they were sent",
  {
    secret: token,
    at: team("a"),
    put: Arbitrary.array(Arbitrary.all({ task: hash, sent: meta }), { minLength: 1, maxLength: 6 }),
    // 33 to 40 characters: never one put, which are 16 to 32.
    missing: Arbitrary.array(text(HEX, 33, 40), { minLength: 1, maxLength: 6 }),
  },
  ({ secret, at, put, missing }) =>
    fresh(
      Effect.gen(function* () {
        const { send, artifact } = client(secret);
        // A hash put twice answers with its last PUT.
        const last = new Map(put.map((one) => [one.task, one.sent] as const));
        const kept = [...last.keys()];

        for (const one of put) {
          yield* send("PUT", artifact(at, one.task), { headers: metaHeaders(one.sent), body: one.task });
        }

        for (const one of missing) {
          expect((yield* send("GET", artifact(at, one))).status, `GET ${one}`).toBe(404);
          expect((yield* send("HEAD", artifact(at, one))).status, `HEAD ${one}`).toBe(404);
        }

        const query = yield* send("POST", `/v8/artifacts?${at.query}`, {
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ hashes: [...kept, ...missing] }),
        });

        expect(query.status).toBe(200);

        const expected = Object.fromEntries([
          ...[...last].map(
            ([one, sent]) =>
              [
                one,
                {
                  taskDurationMs: Number(sent.duration ?? "0"),
                  ...(sent.sha === undefined ? {} : { sha: sent.sha }),
                  ...(sent.dirtyHash === undefined ? {} : { dirtyHash: sent.dirtyHash }),
                },
              ] as const,
          ),
          ...missing.map((one) => [one, null] as const),
        ]);

        expect(decodeBody(Hits, query), "a hit for each kept hash, null for each other").toEqual(expected);
      }),
    ),
  { arbitrary: { runs: 100, seed: SEED } },
);

const event = Arbitrary.all({
  sessionId: text(HEX, 32, 32),
  source: pick(["LOCAL", "REMOTE"]),
  event: pick(["HIT", "MISS"]),
  duration: between(0, 100_000),
});

// T4. Plant: answer status with `disabled`; answer events with 404.
it.effect.prop(
  "T4 property: status answers `enabled` as turbo reads it, and the events route takes any event list and changes no artifact",
  {
    secret: token,
    at: team("a"),
    task: hash,
    bytes: body,
    events: Arbitrary.array(event, { minLength: 0, maxLength: 5 }),
  },
  ({ secret, at, task, bytes, events }) =>
    fresh(
      Effect.gen(function* () {
        const { send, artifact } = client(secret);

        const status = yield* send("GET", `/v8/artifacts/status?${at.query}`);
        expect(status.status).toBe(200);
        // format: turbo decodes this body into its CachingStatus and refuses any word but its four.
        expect(decodeBody(Status, status)).toEqual({ status: "enabled" });

        yield* send("PUT", artifact(at, task), { body: bytes });

        const posted = yield* send("POST", `/v8/artifacts/events?${at.query}`, {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(events.map((one) => ({ ...one, hash: task }))),
        });

        expect(taken(posted), "the events are taken").toBe(true);

        const got = yield* send("GET", artifact(at, task));
        expect([...got.bytes], "the artifact is as it was put").toEqual([...bytes]);
      }),
    ),
  { arbitrary: { runs: 60, seed: SEED } },
);

/** The characters a hash may hold, and a team. Every other character makes a name that cannot be a key. */
const HASH_CHAR = /^[A-Za-z0-9]$/u;

const TEAM_CHAR = /^[A-Za-z0-9_-]$/u;

/** Every ASCII character, controls included: the whole small class, so `/`, `.`, `~` and the like are tried in every case, not by chance. */
const ASCII = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code));

/** Any code point past ASCII that is a whole character (no lone surrogate). */
const wide = between(0x80, 0x10_ffff).pipe(
  Arbitrary.filter((code) => code < 0xd8_00 || code > 0xdf_ff),
  Arbitrary.map((code) => String.fromCodePoint(code)),
);

/**
 * Characters that change where a raw character lands in a URL, so a raw one would test the URL and not the server: the query and fragment marks, `%`,
 * `&` and `=` in a query, and tab, CR and LF, which every URL parser drops. Each is still tried percent-encoded.
 */
const MOVES_IN_PATH = new Set(["?", "#", "%", "\t", "\n", "\r"]);

const MOVES_IN_QUERY = new Set(["?", "#", "%", "&", "=", "\t", "\n", "\r"]);

/** A name that cannot be a key: a good name with one character from outside the allowed set put in its middle, or a name too long. */
const badNames = Arbitrary.all({
  left: text(HEX, 1, 8),
  right: text(HEX, 1, 8),
  wide: Arbitrary.array(wide, { minLength: 1, maxLength: 4 }),
  long: text(HEX, 129, 140),
});

/** A batch body that is no `{ hashes: string[] }`. */
const badBatch = Arbitrary.all({ number: between(-1000, 1000), word: text(HEX, 0, 12) }).pipe(
  Arbitrary.map(({ number, word }) => [
    `{"hashes":${number}}`,
    `{"hashes":"${word}"}`,
    `{"hashes":[${number}]}`,
    `{"hashes":[null,"${word}"]}`,
    `{"hashes":{"${word}":1}}`,
    `{"hashes":null}`,
    `{"hash":["${word}"]}`,
    `[${number}]`,
    `{${word}`,
    word,
  ]),
);

/** A duration header that is no whole number of milliseconds. */
const badDuration = Arbitrary.all({
  named: pick(["-1", "1.5", "abc", "1e3", "0x10", "", "1 2"]),
  fraction: between(0, 1000).pipe(Arbitrary.map((n) => `${n}.5`)),
});

// T5. Plant: let a hash hold `/` (the review's plant); drop the check on the hash; drop the check on the team; let a request with no team through under
// a team named `none`; keep a duration that is not a whole number; let a batch body that is no `{ hashes }` through as an empty query.
it.effect.prop(
  "T5 property: a request whose hash or team holds a character from outside its set, raw or percent-encoded, or is too long, a request with no team, a batch body that is no list of hashes, and a PUT whose duration is not a whole number are refused with 400 and keep nothing",
  { secret: token, at: team("a"), task: hash, bad: badNames, bytes: body, duration: badDuration, batch: badBatch },
  ({ secret, at, task, bad, bytes, duration, batch }) =>
    fresh(
      Effect.gen(function* () {
        const { send, artifact } = client(secret);
        const strangers = [...ASCII, ...bad.wide];
        const named = (mark: string) => `${bad.left}${mark}${bad.right}`;

        const cases = [
          ...strangers.flatMap((mark) =>
            HASH_CHAR.test(mark)
              ? []
              : [
                  {
                    id: `hash ${JSON.stringify(mark)} encoded PUT`,
                    method: "PUT",
                    path: `/v8/artifacts/${encodeURIComponent(named(mark))}?${at.query}`,
                  },
                  {
                    id: `hash ${JSON.stringify(mark)} encoded GET`,
                    method: "GET",
                    path: `/v8/artifacts/${encodeURIComponent(named(mark))}?${at.query}`,
                  },
                  ...(MOVES_IN_PATH.has(mark)
                    ? []
                    : [
                        {
                          id: `hash ${JSON.stringify(mark)} raw PUT`,
                          method: "PUT",
                          path: `/v8/artifacts/${named(mark)}?${at.query}`,
                        },
                      ]),
                ],
          ),
          ...strangers.flatMap((mark) =>
            TEAM_CHAR.test(mark)
              ? []
              : [
                  {
                    id: `slug ${JSON.stringify(mark)} encoded PUT`,
                    method: "PUT",
                    path: `/v8/artifacts/${task}?slug=${encodeURIComponent(named(mark))}`,
                  },
                  {
                    id: `teamId ${JSON.stringify(mark)} encoded PUT`,
                    method: "PUT",
                    path: `/v8/artifacts/${task}?teamId=team_${encodeURIComponent(named(mark))}`,
                  },
                  ...(MOVES_IN_QUERY.has(mark)
                    ? []
                    : [
                        {
                          id: `slug ${JSON.stringify(mark)} raw PUT`,
                          method: "PUT",
                          path: `/v8/artifacts/${task}?slug=${named(mark)}`,
                        },
                        {
                          id: `teamId ${JSON.stringify(mark)} raw PUT`,
                          method: "PUT",
                          path: `/v8/artifacts/${task}?teamId=team_${named(mark)}`,
                        },
                      ]),
                ],
          ),
          { id: "long hash PUT", method: "PUT", path: `/v8/artifacts/${bad.long}?${at.query}` },
          { id: "long slug PUT", method: "PUT", path: `/v8/artifacts/${task}?slug=${bad.long}` },
          { id: "long teamId PUT", method: "PUT", path: `/v8/artifacts/${task}?teamId=team_${bad.long}` },
          { id: "no team PUT", method: "PUT", path: `/v8/artifacts/${task}` },
          { id: "no team GET", method: "GET", path: `/v8/artifacts/${task}` },
          { id: "no team batch", method: "POST", path: "/v8/artifacts" },
        ];

        for (const one of cases) {
          const answer = yield* send(
            one.method,
            one.path,
            one.method === "GET" ? {} : { body: one.method === "PUT" ? bytes : '{"hashes":[]}' },
          );

          expect(answer.status, one.id).toBe(400);
        }

        for (const text of batch) {
          const answer = yield* send("POST", `/v8/artifacts?${at.query}`, { body: text });

          expect(answer.status, `batch body ${JSON.stringify(text)}`).toBe(400);
        }

        for (const value of [duration.named, duration.fraction]) {
          const timed = yield* send("PUT", artifact(at, task), {
            headers: { "x-artifact-duration": value },
            body: bytes,
          });

          expect(timed.status, `duration ${JSON.stringify(value)}`).toBe(400);
        }

        expect((yield* send("GET", artifact(at, task))).status, "nothing was kept").toBe(404);
        // A good PUT on the same key is taken, and a good batch body is answered, so the refusals above are the input's.
        expect(
          taken(yield* send("PUT", artifact(at, task), { headers: { "x-artifact-duration": "7" }, body: bytes })),
          "a good PUT is taken",
        ).toBe(true);
        expect(
          (yield* send("POST", `/v8/artifacts?${at.query}`, { body: JSON.stringify({ hashes: [task] }) })).status,
        ).toBe(200);
      }),
    ),
  { arbitrary: { runs: 20, seed: SEED } },
);

/** Every method a client can send. */
const METHODS = ["GET", "HEAD", "PUT", "POST", "DELETE", "PATCH", "OPTIONS"] as const;

/** A path segment that is no route's. */
const stray = text("abcdefghijklmnopqrstuvwxyz0123456789", 1, 12);

// T6. Plant: answer a path outside `/v8/artifacts` with 400, as a bad hash; let status answer any method; let events answer any method; let the batch
// query answer GET as a missing hash; let an artifact route answer POST as a GET.
it.effect.prop(
  "T6 property: a path that is no v8 route is 404, and each route refuses every method it does not take with 405",
  { secret: token, at: team("a"), task: hash, word: stray },
  ({ secret, at, task, word }) =>
    fresh(
      Effect.gen(function* () {
        const { send, artifact } = client(secret);

        for (const path of [`/${word}`, `/v8/${word}`, `/v8/artifacts${word}`, `/v9/artifacts/${task}`]) {
          for (const method of ["GET", "PUT"]) {
            expect(
              (yield* send(method, `${path}?${at.query}`, method === "PUT" ? { body: "x" } : {})).status,
              `${method} ${path}`,
            ).toBe(404);
          }
        }

        const routes = [
          { path: `/v8/artifacts/status?${at.query}`, takes: ["GET"] },
          { path: `/v8/artifacts/events?${at.query}`, takes: ["POST"] },
          { path: `/v8/artifacts?${at.query}`, takes: ["POST"] },
          { path: artifact(at, task), takes: ["GET", "HEAD", "PUT"] },
        ];

        for (const route of routes) {
          for (const method of METHODS.filter((one) => !route.takes.includes(one))) {
            const carries = method !== "GET" && method !== "HEAD";
            const answer = yield* send(method, route.path, carries ? { body: '{"hashes":[]}' } : {});

            expect(answer.status, `${method} ${route.path}`).toBe(405);
          }
        }
      }),
    ),
  { arbitrary: { runs: 30, seed: SEED } },
);
