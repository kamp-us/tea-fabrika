// The laws of fabrikalfa's health check: `serve(commit)` answers `/health` with the commit it was handed, and nothing else, and `Commit` takes
// exactly what `git rev-parse HEAD` prints. Each case goes in and out as web requests and responses, the shape the Worker hands `serve`, so they
// run on Node with no workerd. Every generator is an Effect Arbitrary.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Array as Arr, Effect, Exit, Schema } from "effect";
import {
  HttpClientRequest,
  HttpClientResponse,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { Commit, Health, serve } from "./Health.ts";

/** A fixed seed makes a red run repeat. */
const SEED = 2666;

const ORIGIN = "https://fabrikalfa.invalid";

// ---- generators

const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum }))).pipe(
    Arbitrary.map((n) => n + 0),
  );

const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

const text = (alphabet: string, min: number, max: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(alphabet.split("")), { minLength: min, maxLength: max }).pipe(
    Arbitrary.map((chars) => chars.join("")),
  );

const HEX = "0123456789abcdef";

/** (a) A commit as `git rev-parse HEAD` prints it: 40 lowercase hex characters. */
const commitText = text(HEX, 40, 40);

/** The same, as the branded value `serve` takes. */
const commit = commitText.pipe(Arbitrary.map((raw) => Schema.decodeUnknownSync(Commit)(raw)));

/** (b) Hex of the wrong length: 0 to 39 or 41 to 64 characters. A SHA-256 id (64) is checked on every run beside the draw. */
const wrongLength = Arbitrary.all({
  short: pick([true, false]),
  shortText: text(HEX, 0, 39),
  longText: text(HEX, 41, 64),
}).pipe(Arbitrary.map(({ short, shortText, longText }) => (short ? shortText : longText)));

const sha256Text = text(HEX, 64, 64);

/** What is not a lowercase hex character: an uppercase `A`-`F`, a `g`-`z`, or a symbol. */
const OUTSIDE = "ABCDEFghijklmnopqrstuvwxyz-_./:+ #%GXZ";

/** (c) 40 characters with at least one outside `[0-9a-f]`. */
const wrongCharacter = Arbitrary.all({
  core: commitText,
  at: between(0, 39),
  bad: pick(OUTSIDE.split("")),
}).pipe(Arbitrary.map(({ core, at, bad }) => `${core.slice(0, at)}${bad}${core.slice(at + 1)}`));

/** (d) A commit with a space, tab or newline before or after it. */
const padded = Arbitrary.all({
  core: commitText,
  space: pick([" ", "\t", "\n", "\r\n"]),
  before: pick([true, false]),
}).pipe(
  Arbitrary.map(({ core, space, before }) => (before ? `${space}${core}` : `${core}${space}`)),
);

/** The paths a prefix, suffix or case-blind match would take; each run checks all of them beside its draw. */
const NEAR = [
  "/",
  "/health/",
  "/health/x",
  "/healthz",
  "/Health",
  "/HEALTH",
  "/api/health",
  "//health",
  "/health.json",
];

/** (e) A path that is not `/health`. */
const otherPath = Arbitrary.array(
  text("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.", 0, 12),
  {
    minLength: 1,
    maxLength: 4,
  },
).pipe(
  Arbitrary.map((segments) => `/${segments.join("/")}`),
  Arbitrary.filter((path) => path !== "/health"),
);

/** (f) A method other than `GET` and `HEAD`. */
const otherMethod = pick(["POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const);

/** (g) A query string: zero to three random `key=value` pairs, empty or `?...`. */
const query = Arbitrary.array(
  Arbitrary.all({
    key: text("abcdefghijklmnopqrstuvwxyz", 1, 8),
    value: text("abcdefghijklmnopqrstuvwxyz0123456789", 0, 12),
  }),
  { minLength: 0, maxLength: 3 },
).pipe(
  Arbitrary.map((pairs) =>
    pairs.length === 0 ? "" : `?${pairs.map(({ key, value }) => `${key}=${value}`).join("&")}`,
  ),
);

// ---- the client

interface Answer {
  readonly status: number;
  readonly headers: Headers;
  readonly body: string;
}

/** One request to `serve(commit)`, answered as the Worker would hand it back, body and all: nothing here strips a HEAD's body. */
const send = Effect.fnUntraced(function* (handed: Commit, method: string, path: string) {
  const request = new Request(`${ORIGIN}${path}`, { method });
  const response = yield* serve(handed).pipe(
    Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(request)),
  );
  const web = HttpServerResponse.toWeb(response);
  const read = HttpClientResponse.fromWeb(HttpClientRequest.get(`${ORIGIN}${path}`), web);
  const body = yield* Effect.orDie(read.text);

  return { status: web.status, headers: web.headers, body } satisfies Answer;
});

const decodeHealth = Schema.decodeUnknownEffect(Schema.fromJsonString(Health));

// ---- the laws

// Plants: answer `commit.slice(0, 7)`; drop `no-store`; match the full URL with its query instead of the path, so a query gets 404.
it.effect.prop(
  "H1: GET /health, with any query, answers 200 as uncached JSON whose body decodes as Health and names the commit handed to serve",
  { handed: commit, search: query },
  ({ handed, search }) =>
    Effect.gen(function* () {
      const answer = yield* send(handed, "GET", `/health${search}`);

      expect(answer.status).toBe(200);
      expect(answer.headers.get("content-type")).toBe("application/json");
      expect(answer.headers.get("cache-control")).toBe("no-store");

      const health = yield* Effect.orDie(decodeHealth(answer.body));

      expect(health).toEqual({ status: "up", commit: handed });
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// Plant: HEAD falls into the 405 branch.
it.effect.prop(
  "H2: HEAD /health, with any query, answers 200 with GET's headers and an empty body",
  { handed: commit, search: query },
  ({ handed, search }) =>
    Effect.gen(function* () {
      const got = yield* send(handed, "GET", `/health${search}`);
      const head = yield* send(handed, "HEAD", `/health${search}`);

      expect(head.status).toBe(200);
      expect(head.status).toBe(got.status);
      expect([...head.headers.entries()]).toEqual([...got.headers.entries()]);
      expect(head.body).toBe("");
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// Plant: the method is not checked, so POST gets 200.
it.effect.prop(
  "H3: any method but GET and HEAD on /health answers 405 with `allow: GET, HEAD` and no commit in the body",
  { handed: commit, method: otherMethod, search: query },
  ({ handed, method, search }) =>
    Effect.gen(function* () {
      const answer = yield* send(handed, method, `/health${search}`);

      expect(answer.status).toBe(405);
      expect(answer.headers.get("allow")).toBe("GET, HEAD");
      expect(answer.body).not.toContain(handed);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// Plants: the route matches `startsWith("/health")`; or it lowercases the path, so `/healthz` or `/Health` gets 200.
it.effect.prop(
  "H4: any path but /health, by any method, answers 404 with no commit in the body",
  {
    handed: commit,
    path: otherPath,
    method: pick(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const),
  },
  ({ handed, path, method }) =>
    Effect.gen(function* () {
      for (const each of [path, ...NEAR]) {
        const answer = yield* send(handed, method, each);

        expect(answer.status, `${method} ${each}`).toBe(404);
        expect(answer.body, `${method} ${each}`).not.toContain(handed);
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

const decodes = (raw: string) => Exit.isSuccess(Schema.decodeUnknownExit(Commit)(raw));

// Plants: the pattern loses an anchor, so a padded commit and long hex pass; or it gains the `i` flag, so an uppercase `A`-`F` passes.
it.prop(
  "H5: Commit decodes every 40-character lowercase hex id and refuses hex of any other length, any character outside [0-9a-f], and whitespace around an id",
  {
    good: commitText,
    long: wrongLength,
    sha256: sha256Text,
    wrong: wrongCharacter,
    around: padded,
  },
  ({ good, long, sha256, wrong, around }) => {
    expect(decodes(good), good).toBe(true);
    expect(decodes(long), long).toBe(false);
    expect(decodes(sha256), sha256).toBe(false);
    expect(decodes(wrong), wrong).toBe(false);
    expect(decodes(around), JSON.stringify(around)).toBe(false);
  },
  { arbitrary: { runs: 200, seed: SEED } },
);
