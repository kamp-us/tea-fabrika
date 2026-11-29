import { describe, expect, it } from "@effect/vitest";
// The App login of ticket 1953: A1 to A9. `Login.appLogin` writes a JWT the App's signing key signs, and the live Layer over a
// `Login.App` checks it with one `GET /app` when it is built, sends the App token on "login" and "app" routes, and signs a new one when
// it is 8 minutes old. Everything runs in memory: the keys are throwaway RSA keys read into the memory store through Secrets' own
// `Signer`, and the live Layer runs over the real `FetchHttpClient.layer` with a stand-in for `fetch`, so no socket opens. The real
// GitHub is I3's and I4's, in GitHubLive.integration.test.ts; the types are T22's and T23's.
import * as Secrets from "@kalfa/secrets";
import * as MemoryStore from "@kalfa/secrets/memory";
import {
  Cause,
  Effect,
  Exit,
  Layer,
  Logger,
  Option,
  Predicate,
  Redacted,
  References,
  Result,
  Schema,
  Tracer,
} from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import {
  AGES,
  allFacts,
  AppKey,
  AppRead,
  AppWrite,
  appIds,
  appTexture,
  claimsAt,
  claims,
  clocks,
  decodedText,
  ED_ITEM,
  EdKey,
  isBase64Url,
  ITEM,
  jwtParts,
  type MayEdSign,
  markedAppId,
  PAIRS,
  plainToken,
  putFirst,
  putKey,
  refusing,
  ROUTES,
  setDown,
  signedByFirst,
  signedFacts,
  signsAsked,
  tokenParts,
  verifiesWith,
  world,
} from "./App.test-support.ts";
import { reachable, SEED, spanText, tokenForms, untyped } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { liveSettings, reply, showsAny } from "./GitHubLive.test-support.ts";
import * as GitHubLive from "./GitHubLive.ts";
import { GET_APP, INSTALLATION_TOKEN } from "./Octokit.test-support.ts";

// ---- the stand-in for `fetch`, as GitHubLive.test.ts has it

/** What the stand-in `fetch` was handed for one request, read back from the real `Request` it made. */
interface Seen {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | undefined;
}

/** What the stand-in answers for a request: a `Response`, or a rejection, which `fetch` does for a failed exchange. */
type Script = (seen: Seen, index: number) => Response | Promise<Response>;

const standIn = (script: Script) => {
  const seen: Array<Seen> = [];

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const body = request.body === null ? undefined : await request.text();

    const entry: Seen = {
      url: request.url,
      method: request.method,
      headers: Object.fromEntries(request.headers),
      body,
    };

    seen.push(entry);

    return script(entry, seen.length - 1);
  };

  return { fetch, seen };
};

/** GitHub's answer to the start check when the App logged in: the App's record. */
const APP_RECORD = () => reply(JSON.stringify({ id: 5640348, slug: "an-app" }));

/** The stand-in that answers every request with a 2xx of the kind its route reads: text for `/zen`, JSON for the rest. */
const answering: Script = (seen) =>
  seen.url.endsWith("/zen")
    ? reply("Approachable is better than simple.", 200, { "content-type": "text/plain; charset=utf-8" })
    : seen.method === "POST"
      ? reply("{}", 201)
      : APP_RECORD();

// ---- running a program over the live Layer, in the memory Secrets world

type World = Layer.Success<typeof world>;

/** What one run did: how it ended, what the stand-in saw, every span and log line, every fact, and the signs the store was asked for. */
interface Run<A, E> {
  readonly exit: Exit.Exit<A, E>;
  readonly seen: ReadonlyArray<Seen>;
  readonly spans: ReadonlyArray<Tracer.Span>;
  readonly logs: ReadonlyArray<string>;
  readonly facts: ReadonlyArray<Secrets.Recorder.Fact>;
  readonly signs: number;
}

const settings = liveSettings({});

/** The live Layer logged in as the App, with the app's declared key or another. */
const asApp = (appId: string) => GitHubLive.layer({ login: new GitHub.Login.App({ appId, key: AppKey }), settings });

/** The live Layer logged in with a plain token. */
const asToken = (token: string) =>
  GitHubLive.layer({ login: new GitHub.Login.Token({ token: Redacted.make(token) }), settings });

type Live = Layer.Layer<GitHub.GitHub, GitHub.GitHubError, HttpClient.HttpClient | World>;

/**
 * Runs `setup` in a fresh memory Secrets world, then `program` over `live` on the stand-in `fetch`, under a recording tracer and a
 * recording logger at every level. The live Layer is built after `setup`, so its start check signs with what `setup` put. With `within`,
 * the Layer is built and the program runs inside a span of that name.
 */
const through = <A, E>(
  live: Live,
  setup: Effect.Effect<void, never, World>,
  program: Effect.Effect<A, E, GitHub.GitHub | World>,
  script: Script,
  within?: string,
): Effect.Effect<Run<A, E | GitHub.GitHubError>> =>
  Effect.gen(function* () {
    const stand = standIn(script);
    const spans: Array<Tracer.Span> = [];
    const logs: Array<string> = [];
    const delegate = yield* Tracer.Tracer;

    const tracer = Tracer.make({
      span(options) {
        const span = delegate.span(options);
        spans.push(span);

        return span;
      },
    });

    const logger = Logger.map(Logger.formatStructured, (entry) => {
      logs.push(JSON.stringify(entry));
    });

    const done = yield* Effect.gen(function* () {
      yield* setup;

      const built = program.pipe(Effect.provide(live.pipe(Layer.provide(FetchHttpClient.layer))));
      const exit = yield* (within === undefined ? built : Effect.withSpan(built, within)).pipe(Effect.exit);

      return { exit, facts: yield* allFacts, signs: yield* signsAsked };
    }).pipe(
      Effect.provide(world),
      Effect.provideService(FetchHttpClient.Fetch, stand.fetch),
      Effect.withTracer(tracer),
      Effect.provide(Logger.layer([logger])),
      Effect.provideService(References.MinimumLogLevel, "All"),
    );

    return { ...done, seen: stand.seen, spans, logs };
  });

/** The token a request was sent with, or `undefined` when it went with none. */
const bearer = (seen: Seen | undefined): string | undefined => {
  const header = seen?.headers["authorization"];

  return header?.startsWith("Bearer ") === true ? header.slice("Bearer ".length) : header;
};

const isGitHubError = Schema.is(GitHub.GitHubError);

/** The typed failure an exit holds, when it died of nothing. */
const failed = <A, E>(exit: Exit.Exit<A, E>): E | undefined =>
  Exit.isFailure(exit) && !Cause.hasDies(exit.cause)
    ? Option.getOrUndefined(Cause.findErrorOption(exit.cause))
    : undefined;

/** The text of the defect an exit died of, or `"undefined"` when it died of none. */
const defect = <A, E>(exit: Exit.Exit<A, E>): string =>
  String(Exit.isFailure(exit) ? Result.getOrUndefined(Cause.findDefect(exit.cause)) : undefined);

/** The `LoginFailed` reason of an exit's `GitHubError`, with the route it names, or `undefined`. */
const loginFailed = <A, E>(exit: Exit.Exit<A, E>) => {
  const error = failed(exit);

  return isGitHubError(error) && Predicate.isTagged(error.reason, "LoginFailed")
    ? { operation: error.operation, login: error.reason.login, cause: error.reason.cause }
    : undefined;
};

/** A cause that is a `GitHubError`, read as one. */
const asGitHubError = (cause: unknown): GitHub.GitHubError | undefined => (isGitHubError(cause) ? cause : undefined);

/** The span a run recorded whose id is a span's parent's id, or `undefined` when the run recorded no such span. */
const parentIn = (spans: ReadonlyArray<Tracer.Span>, span: Tracer.Span | undefined): Tracer.Span | undefined => {
  const parent = span === undefined ? undefined : Option.getOrUndefined(span.parent);

  return parent === undefined ? undefined : spans.find((each) => each.spanId === parent.spanId);
};

/**
 * Which call each `github.app-login` span a run recorded is a child of, found by span id, never by name alone: the start check's
 * `github.call` (route `GET /app`, a child of the span the Layer was built in, `build-and-run`), or a `github.call` that is a child of
 * the span `later-request`. Any other parent is named for what it is, so a sign hung under a call that did not need it fails.
 */
const signParents = (spans: ReadonlyArray<Tracer.Span>): ReadonlyArray<string> =>
  spans
    .filter((span) => span.name === "github.app-login")
    .map((sign) => {
      const call = parentIn(spans, sign);
      const above = parentIn(spans, call);

      if (call?.name !== "github.call") {
        return `not a github.call: ${call?.name ?? "no span of the run"}`;
      }

      if (call.attributes.get("kalfa.github.operation") === GET_APP && above?.name === "build-and-run") {
        return "the start check's call";
      }

      return above?.name === "later-request"
        ? "a later request's call"
        : `a github.call under ${above?.name ?? "no span"}`;
    });

/** The time each law starts at: a drawn time, so the JWT's claims are of a real date. */
const startAt = (texture: { readonly seconds: number }) => TestClock.setTime(texture.seconds * 1000);

const RUNS = 100;

// A4 builds the Layer 39 times a draw (3 App ids by 13 answers): at 100 runs it took 14 s at full depth, over the plan's 10 s, so it
// runs 60. Every class is reached in every run, so each plant is red at any run count.
const START_RUNS = 60;

// A1, the JWT. Plant: write `iss` as a number (a's client id is no number, red); build the claims by joining text (a's quote breaks the
// JSON, red); read `Date.now()` in place of the Clock (b red); round `now` in place of flooring it (b's milliseconds red); give `exp` as
// now + 600 (red); pad the base64url (red); sign the claims part alone (the verify is red); keep the first signature (c's version 2 is
// checked against the key the store holds now, red).
describe("A1, the JWT", () => {
  it.effect.prop(
    "appLogin gives three unpadded base64url parts: the RS256 header, the claims iat (the clock's whole seconds less 60), exp (those plus 540) and iss (the App id as text), and a signature of the first two parts that verifies against the key the store holds now, with one Signed fact of that version",
    { texture: appTexture },
    ({ texture }) =>
      Effect.gen(function* () {
        for (const id of appIds(texture)) {
          for (const clock of clocks(texture)) {
            for (const second of [false, true]) {
              const label = `${id.name}, ${clock.name}, ${second ? "c: the second key over the first" : "c: the first key"}`;

              const done = yield* Effect.gen(function* () {
                yield* putFirst;
                yield* TestClock.setTime(clock.millis);

                if (second) {
                  yield* GitHub.Login.appLogin(AppKey, id.appId);
                  yield* putKey(ITEM, (held) => held.second);
                }

                const token = yield* GitHub.Login.appLogin(AppKey, id.appId);

                return { token: Redacted.value(token), facts: yield* signedFacts };
              }).pipe(Effect.provide(world));

              const jwt = jwtParts(done.token);

              expect(jwt, `${label}: three parts`).toBeDefined();

              if (jwt === undefined) {
                continue;
              }

              expect([jwt.header, jwt.claims, jwt.signature].map(isBase64Url), `${label}: unpadded base64url`).toEqual([
                true,
                true,
                true,
              ]);
              expect(decodedText(jwt.header), label).toBe('{"alg":"RS256","typ":"JWT"}');
              expect(claims(jwt), label).toEqual(claimsAt(id.appId, clock.millis));
              expect(verifiesWith(jwt, (second ? PAIRS.second : PAIRS.first).publicKey), `${label}: verifies`).toBe(
                true,
              );

              if (second) {
                expect(verifiesWith(jwt, PAIRS.first.publicKey), `${label}: not with the key put over`).toBe(false);
              }

              expect(
                done.facts.map((fact) => ({ name: fact.name, version: fact.version })),
                `${label}: one Signed fact a sign`,
              ).toEqual(
                second
                  ? [
                      { name: AppKey.name, version: "1" },
                      { name: AppKey.name, version: "2" },
                    ]
                  : [{ name: AppKey.name, version: "1" }],
              );
            }
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

/** (d) A sign that fails, each reaching its own refusal: what the store holds at the App key's item, or the key's own guard. */
const KEY_FAILURES = [
  { name: "d: the item is empty", setup: Effect.void, key: AppKey, tag: "SecretMissing", reason: "absent" },
  {
    name: "d: the item holds a value",
    setup: MemoryStore.Contents.use((contents) => contents.put(ITEM, "a-value-not-a-key")),
    key: AppKey,
    tag: "SecretMissing",
    reason: "kind",
  },
  {
    name: "d: the item holds an Ed25519 key",
    setup: putKey(ITEM, (held) => held.ed),
    key: AppKey,
    tag: "SecretMissing",
    reason: "algorithm",
  },
  {
    name: "d: the store fails",
    setup: Effect.andThen(putFirst, setDown(true)),
    key: AppKey,
    tag: "SecretsUnavailable",
    reason: undefined,
  },
  { name: "d: the guard refuses", setup: putFirst, key: refusing, tag: "Refused", reason: undefined },
] as const;

/** The reason a failure of a sign holds, when it is a `SecretMissing`. */
const missingReason = <E>(error: E): Secrets.SecretMissing["reason"] | undefined =>
  Schema.is(Secrets.SecretMissing)(error) ? error.reason : undefined;

// A2, a sign that fails gives its own error. Plant: map every failure to one `SecretMissing` (d's `Refused` is lost, red); `Effect.orDie`
// the sign (d dies, red).
describe("A2, a sign that fails gives its own error", () => {
  it.effect.prop(
    "appLogin fails with exactly the error the key's sign gave, a SecretMissing with its reason, a SecretsUnavailable or the guard's own Refused, never a defect and never a token, and nothing is recorded",
    { texture: appTexture },
    ({ texture }) =>
      Effect.gen(function* () {
        for (const id of appIds(texture)) {
          for (const each of KEY_FAILURES) {
            const label = `${id.name}, ${each.name}`;

            const done = yield* Effect.gen(function* () {
              yield* each.setup;
              yield* startAt(texture);

              const exit = yield* GitHub.Login.appLogin(each.key, id.appId).pipe(Effect.exit);
              const direct = yield* each.key.sign(new Uint8Array([1])).pipe(Effect.flip);

              return { exit, direct, facts: yield* allFacts };
            }).pipe(Effect.provide(world));

            const error = failed(done.exit);

            expect(Exit.isFailure(done.exit) && Cause.hasDies(done.exit.cause), `${label}: no defect`).toBe(false);
            expect(Predicate.isTagged(error, each.tag), `${label}: ${each.tag}`).toBe(true);
            expect(missingReason(error), label).toBe(each.reason);
            expect(error, `${label}: the sign's own error`).toEqual(done.direct);
            expect(done.facts, `${label}: nothing recorded`).toEqual([]);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

// A3, only an RSA key signs. Plant: delete the algorithm check (e's Ed25519 sign reaches Secrets and is recorded, red); check after the
// sign (e is recorded, red).
describe("A3, only an RSA key signs", () => {
  it.effect.prop(
    "an Ed25519 key forced past the types dies naming the key before any sign, in appLogin and in the Layer's build, and the store, the recorder and the stand-in saw nothing",
    { texture: appTexture },
    ({ texture }) =>
      Effect.gen(function* () {
        // e: the types refuse an Ed25519 key, so a cast is the only way in.
        const forced: Secrets.SigningKey.Any<Secrets.Signature.RsaPkcs1v15, MayEdSign, never> = untyped(EdKey);

        const setup = Effect.andThen(
          putKey(ED_ITEM, (held) => held.ed),
          startAt(texture),
        );

        for (const id of appIds(texture)) {
          const direct = yield* Effect.gen(function* () {
            yield* setup;

            const exit = yield* GitHub.Login.appLogin(forced, id.appId).pipe(Effect.exit);

            return { exit, facts: yield* allFacts, signs: yield* signsAsked };
          }).pipe(Effect.provide(world));

          const built = yield* through(
            GitHubLive.layer({ login: new GitHub.Login.App({ appId: id.appId, key: forced }), settings }),
            setup,
            GitHub.call(AppRead, {}),
            answering,
          );

          const ways: ReadonlyArray<readonly [string, Run<unknown, unknown>]> = [
            ["appLogin", { ...direct, seen: [], spans: [], logs: [] }],
            ["the Layer's build", built],
          ];

          for (const [way, run] of ways) {
            const label = `${id.name}, e: ${way}`;

            expect(defect(run.exit), `${label}: dies naming the key`).toContain(EdKey.name);
            expect(run.facts, `${label}: nothing recorded`).toEqual([]);
            expect(run.signs, `${label}: the store was never asked`).toBe(0);
          }

          expect(built.seen, `${id.name}: nothing sent`).toEqual([]);
        }
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

/** (f) What the stand-in answers the start's `GET /app`, and the reason the failed `call` holds. */
const START_ANSWERS: ReadonlyArray<{
  readonly name: string;
  readonly script: Script;
  readonly reason: "ClientError" | "ServerError" | "Unavailable" | undefined;
  readonly status?: number;
}> = [
  { name: "f: 200, the App's record", script: answering, reason: undefined },
  {
    name: "f: 401, the key is not the App's",
    script: () =>
      reply(
        JSON.stringify({
          message: "A JSON web token could not be decoded",
          documentation_url: "https://docs.github.com/rest",
          status: "401",
        }),
        401,
      ),
    reason: "ClientError",
    status: 401,
  },
  {
    name: "f: 404, no such App",
    script: () =>
      reply(
        JSON.stringify({
          message: "Integration not found",
          documentation_url: "https://docs.github.com/rest/apps/apps#get-the-authenticated-app",
          status: "404",
        }),
        404,
      ),
    reason: "ClientError",
    status: 404,
  },
  {
    name: "f: 403, the rate limit",
    script: () => reply(JSON.stringify({ message: "API rate limit exceeded for installation." }), 403),
    reason: "ClientError",
    status: 403,
  },
  { name: "f: 500", script: () => reply("{}", 500), reason: "ServerError", status: 500 },
  { name: "f: 502", script: () => reply("{}", 502), reason: "ServerError", status: 502 },
  { name: "f: 503", script: () => reply("{}", 503), reason: "ServerError", status: 503 },
  { name: "f: no answer", script: () => Promise.reject(new TypeError("fetch failed")), reason: "Unavailable" },
];

/** The status a `GitHubError`'s reason holds, when it holds one. */
const heldStatus = (error: GitHub.GitHubError | undefined): number | undefined =>
  Predicate.isTagged(error?.reason, "ClientError") || Predicate.isTagged(error?.reason, "ServerError")
    ? error.reason.status
    : undefined;

// A4, the start check. Plant: skip the start check (f's 401 builds, red); fail only on a 401 (f's 404 builds, red); pass a 5xx as "GitHub
// is down, start anyway" (f's 503 builds, red); map the failure to `Unavailable` (f's reason is not `LoginFailed`, red); sign a second
// token for the first call (two `Signed` facts, red).
describe("A4, the start check", () => {
  it.effect.prop(
    "building the live Layer as the App sends one GET /app with the first App token and builds only on its 200; any other answer, or a sign that fails, stops the build with GitHubError for GET /app, reason LoginFailed for app, its cause what call gave or the sign's own error; a built Layer's first call sends the start's token and signs nothing more",
    { texture: appTexture },
    ({ texture }) =>
      Effect.gen(function* () {
        const setup = Effect.andThen(putFirst, startAt(texture));

        for (const id of appIds(texture)) {
          for (const answer of START_ANSWERS) {
            const label = `${id.name}, ${answer.name}`;
            const run = yield* through(asApp(id.appId), setup, GitHub.call(AppRead, {}), answer.script);
            const start = run.seen[0];

            expect(start?.method, `${label}: the start check`).toBe("GET");
            expect(start?.url, `${label}: the start check`).toBe("https://api.github.com/app");
            expect(signedByFirst(bearer(start)), `${label}: sent with an App token the key signed`).toBe(true);

            if (answer.reason === undefined) {
              expect(Exit.isSuccess(run.exit), `${label}: built`).toBe(true);
              expect(run.seen, `${label}: the start and the call`).toHaveLength(2);
              expect(bearer(run.seen[1]), `${label}: the call sends the start's token`).toBe(bearer(start));
              expect(
                run.facts.filter((fact) => Predicate.isTagged(fact, "Signed")),
                `${label}: one sign`,
              ).toHaveLength(1);

              continue;
            }

            const held = loginFailed(run.exit);

            expect(run.seen, `${label}: only the start check`).toHaveLength(1);
            expect(held?.operation, `${label}: the start check failed`).toBe(GET_APP);
            expect(held?.login, label).toBe("app");
            const cause = asGitHubError(held?.cause);

            expect(cause, `${label}: the cause is what call gave`).toBeDefined();
            expect(cause?.operation, label).toBe(GET_APP);
            expect(cause?.reason._tag, label).toBe(answer.reason);
            expect(heldStatus(cause), label).toBe(answer.status);
          }

          for (const each of KEY_FAILURES) {
            const label = `${id.name}, f: a sign that fails, ${each.name}`;

            const run = yield* through(
              GitHubLive.layer({ login: new GitHub.Login.App({ appId: id.appId, key: each.key }), settings }),
              Effect.andThen(each.setup, startAt(texture)),
              GitHub.call(AppRead, {}),
              answering,
            );

            const held = loginFailed(run.exit);

            expect(run.seen, `${label}: nothing sent`).toEqual([]);
            expect(held?.operation, label).toBe(GET_APP);
            expect(held?.login, label).toBe("app");
            expect(Predicate.isTagged(held?.cause, each.tag), `${label}: the cause is the sign's own error`).toBe(true);
            expect(missingReason(held?.cause), label).toBe(each.reason);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: START_RUNS } },
  );
});

// A5, who each route is sent as. Plant: send no token on an "app" route (g red); send the plain token on an "app" route under a token
// login (h reaches the stand-in, red); send the App token on a "none" route (g red).
describe("A5, who each route is sent as", () => {
  it.effect.prop(
    'under an App login a "login" and an "app" route go with the current App token and a "none" route with no authorization; under a token login a "login" route goes with the plain token, and an "app" route fails with GitHubError naming it, reason LoginFailed for app, and nothing is sent',
    { texture: appTexture },
    ({ texture }) =>
      Effect.gen(function* () {
        const setup = Effect.andThen(putFirst, startAt(texture));
        const token = plainToken(texture);

        for (const route of ROUTES) {
          const label = route.name;
          const app = yield* through(asApp(markedAppId(texture)), setup, route.call, answering);

          expect(Exit.isSuccess(app.exit), `${label}: under an App login`).toBe(true);
          expect(app.seen, `${label}: the start and the call`).toHaveLength(2);
          expect(bearer(app.seen[1]), `${label}: under an App login`).toBe(
            route.auth === "none" ? undefined : bearer(app.seen[0]),
          );
          expect(signedByFirst(bearer(app.seen[0])), `${label}: the App token the key signed`).toBe(true);

          const plain = yield* through(asToken(token), setup, route.call, answering);
          const held = loginFailed(plain.exit);

          if (route.auth === "app") {
            expect(plain.seen, `h: ${label}: nothing sent`).toEqual([]);
            expect(held?.operation, `h: ${label}`).toBe(route.route);
            expect(held?.login, `h: ${label}`).toBe("app");
          } else {
            expect(Exit.isSuccess(plain.exit), `h: ${label}`).toBe(true);
            expect(plain.seen, `h: ${label}: no start check`).toHaveLength(1);
            expect(bearer(plain.seen[0]), `h: ${label}`).toBe(route.auth === "none" ? undefined : token);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

// A6, one token is reused, then made again. Plant: sign on every call (i's 1 s call records a second fact, red); cache forever (i's 9 min
// call sends the old token, red); keep the token 10 minutes (i's 9 min call sends an expired token, red); guard the cache with a plain
// get-then-set (i's calls at once sign more than once, red).
describe("A6, one token is reused, then made again", () => {
  it.effect.prop(
    "a call under 8 minutes after the token was signed sends the same token and records nothing; at 8 minutes or more a new token is signed with the clock's new iat and every later call sends it; calls started at once on an expired cache sign exactly once and send one token",
    { texture: appTexture },
    ({ texture }) =>
      Effect.gen(function* () {
        const setup = Effect.andThen(putFirst, startAt(texture));
        const appId = markedAppId(texture);

        for (const age of AGES) {
          const run = yield* through(
            asApp(appId),
            setup,
            Effect.gen(function* () {
              yield* TestClock.adjust(age.millis);
              yield* GitHub.call(AppRead, {}).pipe(Effect.withSpan("later-request"));
              yield* GitHub.call(AppRead, {});
            }),
            answering,
            "build-and-run",
          );

          const [start, first, later] = run.seen.map(bearer);

          expect(Exit.isSuccess(run.exit), age.name).toBe(true);
          expect(run.seen, age.name).toHaveLength(3);
          expect(first === start, `${age.name}: the start's token is reused`).toBe(!age.fresh);
          expect(later, `${age.name}: a later call sends the same token`).toBe(first);
          expect([start, first].map(signedByFirst), `${age.name}: each token the key signed`).toEqual([true, true]);
          expect(signParents(run.spans), `${age.name}: each sign is a child of the call that needed it`).toEqual(
            age.fresh ? ["the start check's call", "a later request's call"] : ["the start check's call"],
          );
          expect(
            run.facts.filter((fact) => Predicate.isTagged(fact, "Signed")),
            age.name,
          ).toHaveLength(age.fresh ? 2 : 1);

          const jwt = jwtParts(first ?? "");

          expect(
            jwt === undefined ? undefined : claims(jwt),
            `${age.name}: the claims of the time it was signed`,
          ).toEqual(claimsAt(appId, texture.seconds * 1000 + (age.fresh ? age.millis : 0)));
        }

        const together = yield* through(
          asApp(appId),
          setup,
          Effect.gen(function* () {
            yield* TestClock.adjust("8 minutes");
            yield* Effect.all(
              Array.from({ length: texture.together }, () => GitHub.call(AppRead, {})),
              { concurrency: "unbounded" },
            ).pipe(Effect.withSpan("later-request"));
          }),
          answering,
          "build-and-run",
        );

        const [start, ...calls] = together.seen.map(bearer);
        const label = `i: ${texture.together} calls at once`;

        expect(Exit.isSuccess(together.exit), label).toBe(true);
        expect(calls, label).toHaveLength(texture.together);
        expect(new Set(calls).size, `${label}: one token`).toBe(1);
        expect(calls[0] === start, `${label}: a new one`).toBe(false);
        expect([start, calls[0]].map(signedByFirst), `${label}: each token the key signed`).toEqual([true, true]);
        expect(signParents(together.spans), `${label}: each sign is a child of a call that needed it`).toEqual([
          "the start check's call",
          "a later request's call",
        ]);
        expect(
          together.facts.filter((fact) => Predicate.isTagged(fact, "Signed")),
          `${label}: one sign`,
        ).toHaveLength(2);
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

/** (l) What fails a later sign once the token is 8 minutes old, and what makes the store answer again. */
const LATER_FAILURES = [
  { name: "l: the store fails", fail: setDown(true), mend: setDown(false), tag: "SecretsUnavailable" },
  {
    name: "l: the key is taken out",
    fail: MemoryStore.Contents.use((contents) => contents.remove(ITEM)),
    mend: putFirst,
    tag: "SecretMissing",
  },
] as const;

// A7, a later failure fails the call and is not kept. Plant: keep a failure in the cache (l's mended call still fails, red); send the
// request with the old token when the sign fails (l reaches the stand-in, red).
describe("A7, a later failure fails the call and is not kept", () => {
  it.effect.prop(
    "once the token is 8 minutes old, a sign that fails fails the call with GitHubError naming its route, reason LoginFailed for app with the sign's error as cause, and nothing is sent; once the store answers again the next call signs and is sent",
    { texture: appTexture },
    ({ texture }) =>
      Effect.gen(function* () {
        const setup = Effect.andThen(putFirst, startAt(texture));

        for (const each of LATER_FAILURES) {
          for (const route of [AppRead, GitHub.route(INSTALLATION_TOKEN, { auth: "app" })] as const) {
            const label = `${each.name}, ${route.route}`;

            const run = yield* through(
              asApp(markedAppId(texture)),
              setup,
              Effect.gen(function* () {
                yield* TestClock.adjust("8 minutes");
                yield* each.fail;

                const later = yield* GitHub.call(
                  route,
                  route === AppRead ? {} : { params: { installation_id: 7 } },
                ).pipe(Effect.exit);

                yield* each.mend;
                yield* GitHub.call(AppRead, {});

                return later;
              }),
              answering,
            );

            const later = Exit.isSuccess(run.exit) ? run.exit.value : undefined;
            const held = later === undefined ? undefined : loginFailed(later);

            expect(Exit.isSuccess(run.exit), `${label}: the mended call is sent`).toBe(true);
            expect(held?.operation, label).toBe(route.route);
            expect(held?.login, label).toBe("app");
            expect(Predicate.isTagged(held?.cause, each.tag), `${label}: the cause is the sign's own error`).toBe(true);
            expect(run.seen, `${label}: the start and the mended call only`).toHaveLength(2);
            expect(bearer(run.seen[1]) === bearer(run.seen[0]), `${label}: the mended call signed anew`).toBe(false);
            expect(run.seen.map(bearer).map(signedByFirst), `${label}: each token the key signed`).toEqual([
              true,
              true,
            ]);
            expect(
              run.facts.filter((fact) => Predicate.isTagged(fact, "Signed")),
              label,
            ).toHaveLength(2);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

// A8, an "app" route takes no token of the call's. Plant: keep the check for "none" routes only (k is sent with the call's token, red);
// write the token into the defect (k's token shows, red).
describe("A8, an app route takes no token of the call's", () => {
  it.effect.prop(
    "a token forced past CallOptions onto an app route dies naming the route and holding no part of the token, and nothing is sent for it",
    { texture: appTexture },
    ({ texture }) =>
      Effect.gen(function* () {
        const setup = Effect.andThen(putFirst, startAt(texture));
        const token = `${plainToken(texture)}k`;
        // k: the types refuse a token on an "app" route, so a cast is the only way in.
        const options = untyped({ token: Redacted.make(token) });

        for (const [route, input] of [
          [AppRead, {}],
          [AppWrite, { params: { installation_id: 3 } }],
        ] as const) {
          for (const [way, live, before] of [
            ["an App login", asApp(markedAppId(texture)), 1],
            ["a token login", asToken(plainToken(texture)), 0],
          ] as const) {
            const label = `k: ${route.route}, under ${way}`;
            const run = yield* through(live, setup, GitHub.call(route, untyped(input), options), answering);
            const said = defect(run.exit);

            expect(Exit.isFailure(run.exit) && Cause.hasDies(run.exit.cause), `${label}: dies`).toBe(true);
            expect(said, `${label}: names the route`).toContain(route.route);
            expect(
              showsAny([said, Exit.isFailure(run.exit) ? Cause.pretty(run.exit.cause) : ""], tokenForms(token)),
              label,
            ).toEqual([]);
            expect(run.seen, `${label}: nothing sent for it`).toHaveLength(before);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

/** Every text a run shows, the token's own header left out: spans, log lines, each URL, header and body the stand-in saw, and each rendering of a failure. */
const shownBy = <A, E>(run: Run<A, E>): ReadonlyArray<string> => {
  const error = failed(run.exit);

  return [
    ...run.spans.map(spanText),
    ...run.logs,
    ...run.seen.flatMap((seen) => [
      seen.url,
      seen.body ?? "",
      ...Object.entries(seen.headers)
        .filter(([name]) => name !== "authorization")
        .flatMap(([name, value]) => [name, value]),
    ]),
    ...(Exit.isFailure(run.exit) ? [Cause.pretty(run.exit.cause)] : []),
    ...(error === undefined
      ? []
      : [
          String(error),
          JSON.stringify(error),
          ...(Predicate.isObject(error) ? reachable(error) : []),
          ...(Predicate.isTagged(error, "GitHubError")
            ? [JSON.stringify(Schema.encodeUnknownSync(Schema.toCodecJson(GitHub.GitHubError))(error))]
            : []),
        ]),
  ];
};

/** The App tokens a run sent, read from the one place they may be: the stand-in's `authorization` header. */
const sentTokens = <A, E>(run: Run<A, E>): ReadonlyArray<string> =>
  run.seen.flatMap((seen) => {
    const token = bearer(seen);

    return token === undefined ? [] : [token];
  });

// A9, nothing shows the App token or the signed bytes [secrets]. Plant: annotate `github.app-login` with the claims (j's marker in the App
// id shows, red); put the token in `LoginFailed`'s cause on a failed start (f's 401 run shows it, red); log the token at debug (red); put
// the request's headers in `Unavailable`'s cause (f's no-answer run shows it, red).
describe("A9, nothing shows the App token or the signed bytes", () => {
  it.effect.prop(
    "over the flows of A1, A4, A5, A6 and A7, no span, log line, URL, other header, body or rendering of an error holds the marker in the App id, the token, its signature part or its signed-bytes part, written or decoded; the only place the token is, is the authorization header",
    { texture: appTexture },
    ({ texture }) =>
      Effect.gen(function* () {
        const appId = markedAppId(texture);
        const setup = Effect.andThen(putFirst, startAt(texture));

        const signed = yield* through(
          asToken(plainToken(texture)),
          setup,
          GitHub.Login.appLogin(AppKey, appId),
          answering,
        );

        const flows: ReadonlyArray<{ readonly name: string; readonly run: Run<unknown, unknown> }> = [
          { name: "j: appLogin", run: signed },
          ...(yield* Effect.forEach(
            START_ANSWERS,
            (answer) =>
              Effect.map(through(asApp(appId), setup, GitHub.call(AppRead, {}), answer.script), (run) => ({
                name: `j: the start, ${answer.name}`,
                run,
              })),
            { concurrency: 1 },
          )),
          ...(yield* Effect.forEach(
            KEY_FAILURES,
            (each) =>
              Effect.map(
                through(
                  GitHubLive.layer({ login: new GitHub.Login.App({ appId, key: each.key }), settings }),
                  Effect.andThen(each.setup, startAt(texture)),
                  GitHub.call(AppRead, {}),
                  answering,
                ),
                (run) => ({ name: `j: the start, ${each.name}`, run }),
              ),
            { concurrency: 1 },
          )),
          ...(yield* Effect.forEach(
            ROUTES,
            (route) =>
              Effect.map(through(asApp(appId), setup, route.call, answering), (run) => ({
                name: `j: ${route.name}`,
                run,
              })),
            { concurrency: 1 },
          )),
          {
            name: "j: a token made again at 9 min",
            run: yield* through(
              asApp(appId),
              setup,
              Effect.andThen(TestClock.adjust("9 minutes"), GitHub.call(AppRead, {})),
              answering,
            ),
          },
          ...(yield* Effect.forEach(
            LATER_FAILURES,
            (each) =>
              Effect.map(
                through(
                  asApp(appId),
                  setup,
                  Effect.gen(function* () {
                    yield* TestClock.adjust("8 minutes");
                    yield* each.fail;
                    yield* GitHub.call(AppRead, {});
                  }),
                  answering,
                ),
                (run) => ({ name: `j: ${each.name}`, run }),
              ),
            { concurrency: 1 },
          )),
        ];

        const tokens = [
          ...(Exit.isSuccess(signed.exit) ? [Redacted.value(signed.exit.value)] : []),
          ...flows.flatMap((flow) => sentTokens(flow.run)),
        ];

        expect(tokens.length, "the flows sent App tokens").toBeGreaterThan(START_ANSWERS.length);

        const forms = [appId, ...tokens.flatMap((token) => [...tokenParts(token), ...tokenForms(token)])];

        for (const flow of flows) {
          expect(showsAny(shownBy(flow.run), forms), flow.name).toEqual([]);
        }
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});
