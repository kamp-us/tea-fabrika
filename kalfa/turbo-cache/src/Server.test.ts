// T1 to T5, the laws of the cache's HTTP face: what turbo's Remote Cache API v8 client (crates/turborepo-api-client in vercel/turborepo) sends, answered
// by `serve` on the memory store (`@kalfa/turbo-cache/memory`). Each case runs on a store of its own and goes in and out as web requests and responses,
// the shape the Worker hands `serve`, so every pull request runs them with no workerd. Every generator is an Effect Arbitrary. Each case tries every class
// its law names (each refusal, each route, each metadata header present and absent), so every class is reached in every run.
import { createHash } from "node:crypto";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Array as Arr, Effect, Redacted, Schema } from "effect";
import * as Digest from "effect/crypto/Digest";
import { HttpClientRequest, HttpClientResponse, HttpServerRequest, HttpServerResponse } from "effect/http";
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
  const handler = serve(Redacted.make(sha256(secret)));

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
  Schema.Record(Schema.String, Schema.NullOr(Schema.Struct({ taskDurationMs: Schema.Finite }))),
);

/** An answer's body read with `schema`. */
const decodeBody = <S extends Schema.Decoder<unknown>>(schema: S, answer: Answer): S["Type"] =>
  Schema.decodeUnknownSync(schema)(new TextDecoder().decode(answer.bytes));

/** A case on a store of its own. */
const fresh = <A, E>(effect: Effect.Effect<A, E, MemoryArtifacts.Requires>) =>
  effect.pipe(Effect.provide(MemoryArtifacts.layer), Effect.provide(Digest.layerWebCrypto));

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
          const broken = serve(Redacted.make(cut));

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

// T2. Plant: drop the dirty hash header; key by hash alone, so two teams share an artifact; read the team from `slug` only; answer HEAD with no
// headers.
it.effect.prop(
  "T2 property: a PUT then a GET under the same team and hash gives back the same bytes and each of duration, tag, sha and dirty hash exactly when it was sent; HEAD answers the same headers with no body; another team does not see it",
  { secret: token, at: team("a"), elsewhere: team("e"), task: hash, bytes: body, sent: meta, laterBytes: body },
  ({ secret, at, elsewhere, task, bytes, sent, laterBytes }) =>
    fresh(
      Effect.gen(function* () {
        const { send, artifact } = client(secret);
        const later = `${task}0`;

        const put = yield* send("PUT", artifact(at, task), {
          headers: { "content-type": "application/octet-stream", ...metaHeaders(sent) },
          body: bytes,
        });

        expect(taken(put), "the PUT is taken").toBe(true);

        // A second artifact under the same team, so a GET that answers with the last PUT is seen.
        yield* send("PUT", artifact(at, later), { body: laterBytes });

        const got = yield* send("GET", artifact(at, task));
        expect(got.status).toBe(200);
        expect([...got.bytes], "the same bytes come back").toEqual([...bytes]);

        const head = yield* send("HEAD", artifact(at, task));
        expect(head.status).toBe(200);
        expect(head.bytes.length, "HEAD has no body").toBe(0);

        for (const key of KEYS) {
          const value = sent[key] ?? null;

          expect(got.headers.get(HEADERS[key]), `GET ${HEADERS[key]}`).toBe(value);
          expect(head.headers.get(HEADERS[key]), `HEAD ${HEADERS[key]}`).toBe(value);
        }

        expect((yield* send("GET", artifact(elsewhere, task))).status, "another team does not see it").toBe(404);
        expect((yield* send("HEAD", artifact(elsewhere, task))).status, "another team does not see it").toBe(404);
      }),
    ),
  { arbitrary: { runs: 100, seed: SEED } },
);

// T3. Plant: answer a missing artifact with 200 and an empty body; answer the batch query with a hit for every hash; answer every hit with duration 0.
it.effect.prop(
  "T3 property: an artifact never put is 404 on GET and HEAD, and the batch query answers null for it and a hit with its duration in milliseconds for each that was put",
  {
    secret: token,
    at: team("a"),
    kept: Arbitrary.array(hash, { minLength: 1, maxLength: 6 }),
    // 33 to 40 characters: never one of `kept`, which are 16 to 32.
    missing: Arbitrary.array(text(HEX, 33, 40), { minLength: 1, maxLength: 6 }),
    duration: between(0, 10_000_000),
  },
  ({ secret, at, kept, missing, duration }) =>
    fresh(
      Effect.gen(function* () {
        const { send, artifact } = client(secret);

        for (const one of kept) {
          yield* send("PUT", artifact(at, one), { headers: { "x-artifact-duration": String(duration) }, body: one });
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
          ...kept.map((one) => [one, { taskDurationMs: duration }] as const),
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

/** A hash or a team that cannot be a key: a character turbo never sends in one, or too long. A bare `..` is no case: every URL client folds it away before sending. */
const badName = Arbitrary.all({
  named: pick(["a.b", "a%2Fb", "a%20b", "a%00b", "a%2E%2E", "a:b", "a%5Cb"]),
  long: text(HEX, 129, 140),
});

/** A duration header that is no whole number of milliseconds. */
const badDuration = Arbitrary.all({
  named: pick(["-1", "1.5", "abc", "1e3", "0x10", "", "1 2"]),
  fraction: between(0, 1000).pipe(Arbitrary.map((n) => `${n}.5`)),
});

// T5. Plant: drop the check on the hash; drop the check on the team; let a request with no team through under a team named `none`; keep a duration
// that is not a whole number.
it.effect.prop(
  "T5 property: a request whose hash or team cannot be a key, a request with no team, and a PUT whose duration is not a whole number are refused with 400 and keep nothing",
  { secret: token, at: team("a"), task: hash, bad: badName, bytes: body, duration: badDuration },
  ({ secret, at, task, bad, bytes, duration }) =>
    fresh(
      Effect.gen(function* () {
        const { send, artifact } = client(secret);

        const cases = [bad.named, bad.long].flatMap((name) => [
          { id: `hash ${name} PUT`, method: "PUT", path: `/v8/artifacts/${name}?${at.query}` },
          { id: `hash ${name} GET`, method: "GET", path: `/v8/artifacts/${name}?${at.query}` },
          { id: `slug ${name} PUT`, method: "PUT", path: `/v8/artifacts/${task}?slug=${name}` },
          { id: `teamId ${name} PUT`, method: "PUT", path: `/v8/artifacts/${task}?teamId=team_${name}` },
        ]);

        cases.push(
          { id: "no team PUT", method: "PUT", path: `/v8/artifacts/${task}` },
          { id: "no team GET", method: "GET", path: `/v8/artifacts/${task}` },
          { id: "no team batch", method: "POST", path: "/v8/artifacts" },
        );

        for (const one of cases) {
          const answer = yield* send(
            one.method,
            one.path,
            one.method === "GET" ? {} : { body: one.method === "PUT" ? bytes : '{"hashes":[]}' },
          );

          expect(answer.status, one.id).toBe(400);
        }

        for (const value of [duration.named, duration.fraction]) {
          const timed = yield* send("PUT", artifact(at, task), {
            headers: { "x-artifact-duration": value },
            body: bytes,
          });

          expect(timed.status, `duration ${JSON.stringify(value)}`).toBe(400);
        }

        expect((yield* send("GET", artifact(at, task))).status, "nothing was kept").toBe(404);
        // A good PUT on the same key is taken, so the refusals above are the input's.
        expect(
          taken(yield* send("PUT", artifact(at, task), { headers: { "x-artifact-duration": "7" }, body: bytes })),
          "a good PUT is taken",
        ).toBe(true);
      }),
    ),
  { arbitrary: { runs: 60, seed: SEED } },
);
