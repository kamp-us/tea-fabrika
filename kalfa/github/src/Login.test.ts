// L1 to L8, the App and installation logins (ticket 2661): who each route is sent as, the token ask and its narrowing, the token
// auth-app keeps and renews, the check at build, a key that cannot sign, what never shows, and a plain token on an App route.
// L9 and L10, auth-app's two retries (ticket 2700): a JWT GitHub refuses for its time, and a new token's first 401.
// Each runs the real `logIn` over the fake GitHub of Login.test-support.ts, which sits on `GitHubTest.layer`, with throwaway
// keys made when the file loads. Nothing reaches the network. The live Layer's half is H11 (GitHubLive.test.ts), and workerd's
// is W1 and W2 (Login.integration.test.ts).
import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Fiber, Predicate, Queue, Redacted, Schema } from "effect";
import { TestClock } from "effect/testing";
import { between, failure, reachable, SEED, spanText, tokenForms, untyped } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import {
  app,
  APP_ROUTE,
  atStart,
  badKeys,
  bothTo,
  clockTo,
  type FakeOptions,
  drawn,
  FindInstallation,
  GetRepo,
  installation,
  issuedToken,
  json,
  keyAt,
  keyForms,
  markerOf,
  MINUTE,
  moveTo,
  narrowings,
  observe,
  otherKey,
  readJwt,
  refusals,
  refusedWith,
  REPO,
  type Run,
  SKEW_TEXTS,
  replicationTimes,
  START,
  TOKEN_ROUTE,
  tokenOf,
  tokenOk,
  untilSent,
  Zen,
} from "./Login.test-support.ts";
import * as Login from "./Login.ts";

/** A call of each route kind (p): a `login` route, an `auth: "app"` route, an `auth: "none"` route, a login route with its own token. */
const routeKinds = (perCall: string) =>
  Effect.all([
    GitHub.call(GetRepo, { params: REPO }),
    GitHub.call(FindInstallation, { params: REPO }),
    GitHub.call(Zen, {}),
    GitHub.call(GetRepo, { params: REPO }, { token: Redacted.make(perCall) }),
  ]);

/** Whether a text is a JWT of the App: RS256, its id as `iss`, ten minutes long, signed with the key's public half. */
const isAppJwt = (text: string | undefined, appId: number, publicPem: string): boolean => {
  const jwt = text === undefined ? undefined : readJwt(text, publicPem);

  return (
    jwt !== undefined &&
    jwt.verified &&
    jwt.header.alg === "RS256" &&
    jwt.header.typ === "JWT" &&
    jwt.claims.iss === appId &&
    jwt.claims.exp === jwt.claims.iat + 600
  );
};

// L1. Plant: send an `auth: "app"` route as the wire's Login with no token (the app class goes red); sign with `iss` set to a fixed
// id (every draw of (a) but that one goes red).
describe("L1, an App login", () => {
  it.effect.prop(
    "a login route and an auth: app route go with a JWT whose header is RS256 JWT, whose iss is the App id, whose exp is iat plus 600, and whose signature verifies with the key's public half; a none route goes with nothing; a per-call token goes as given",
    { draw: drawn },
    ({ draw }) =>
      Effect.gen(function* () {
        const pair = keyAt(draw.key);
        const perCall = `ghp_${markerOf(draw.marker, draw.length)}`;

        const run = yield* observe(
          app(draw, pair.privatePem),
          { appId: draw.appId, publicPem: pair.publicPem },
          routeKinds(perCall),
        );

        expect(Exit.isSuccess(run.exit), "the run succeeds").toBe(true);

        // The check first, then the four calls.
        const [check, login, asApp, none, given, ...rest] = run.seen;

        expect(rest, "nothing more is sent").toEqual([]);
        expect(check?.route, "the check").toBe(APP_ROUTE);
        expect(isAppJwt(tokenOf(check), draw.appId, pair.publicPem), "the check goes as the App").toBe(true);
        expect(isAppJwt(tokenOf(login), draw.appId, pair.publicPem), "p: a login route goes as the App").toBe(true);
        expect(isAppJwt(tokenOf(asApp), draw.appId, pair.publicPem), "p: an app route goes as the App").toBe(true);
        expect(none?.auth._tag, "p: a none route goes with nobody").toBe("None");
        expect(tokenOf(given), "p: a per-call token goes as given").toBe(perCall);
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

// L2. Plant: send `auth: "app"` routes with the installation token (the app class goes red).
describe("L2, an installation login", () => {
  it.effect.prop(
    "a login route goes with exactly the token the fake answered, an auth: app route with a JWT that verifies, a none route with nothing, and a per-call token as given",
    { draw: drawn },
    ({ draw }) =>
      Effect.gen(function* () {
        const pair = keyAt(draw.key);
        const perCall = `ghp_${markerOf(draw.marker, draw.length)}`;

        const run = yield* observe(
          installation(draw, pair.privatePem),
          { appId: draw.appId, publicPem: pair.publicPem },
          routeKinds(perCall),
        );

        expect(Exit.isSuccess(run.exit), "the run succeeds").toBe(true);

        const [check, login, asApp, none, given, ...rest] = run.seen;

        expect(rest, "nothing more is sent").toEqual([]);
        expect(check?.route, "the check is the token ask").toBe(TOKEN_ROUTE);
        expect(isAppJwt(tokenOf(check), draw.appId, pair.publicPem), "the token ask goes as the App").toBe(true);
        expect(tokenOf(login), "p: a login route goes with the installation token").toBe(issuedToken(draw.appId, 0));
        expect(isAppJwt(tokenOf(asApp), draw.appId, pair.publicPem), "p: an app route goes as the App").toBe(true);
        expect(none?.auth._tag, "p: a none route goes with nobody").toBe("None");
        expect(tokenOf(given), "p: a per-call token goes as given").toBe(perCall);
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

// L3. Plant: always send `permissions: {}` when none was asked (the "neither" and "repositories only" mixes go red); drop
// `repositories` (the "repositories only" and "both" mixes go red).
describe("L3, the token ask", () => {
  it.effect.prop(
    "the token ask goes to installation_id, the drawn id, and its body holds exactly the repositories and permissions asked; a part left out is absent, never null, [] or {}",
    { draw: drawn },
    ({ draw }) =>
      Effect.gen(function* () {
        const pair = keyAt(draw.key);

        for (const each of narrowings(draw)) {
          const run = yield* observe(
            installation(draw, pair.privatePem, each),
            { appId: draw.appId, publicPem: pair.publicPem },
            Effect.void,
          );

          const ask = run.seen[0];

          expect(Exit.isSuccess(run.exit), each.name).toBe(true);
          expect(run.seen, `${each.name}: one ask`).toHaveLength(1);
          expect(ask?.route, each.name).toBe(TOKEN_ROUTE);
          expect(ask?.params, `${each.name}: the installation`).toEqual({
            installation_id: String(draw.installationId),
          });
          expect(ask?.path, `${each.name}: the path`).toBe(`/app/installations/${draw.installationId}/access_tokens`);
          expect(ask?.body, `${each.name}: exactly what was asked`).toStrictEqual({
            ...(each.repositories === undefined ? {} : { repositories: [...each.repositories] }),
            ...(each.permissions === undefined ? {} : { permissions: { ...each.permissions } }),
          });
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

/** (t) How far the clock moves after the login, and whether auth-app's window of 59 minutes is over by then. */
const TIMES = [
  { name: "t: no time", moved: 0, over: false },
  { name: "t: 30 minutes", moved: 30 * MINUTE, over: false },
  { name: "t: 59 minutes less 1 second", moved: 59 * MINUTE - 1000, over: false },
  { name: "t: 59 minutes and 1 second", moved: 59 * MINUTE + 1000, over: true },
  { name: "t: 61 minutes", moved: 61 * MINUTE, over: true },
] as const;

// L4. Plant: keep the first token in a `Ref` in `logIn` and never ask again (the 59 min 1 s and 61 min classes go red); make
// auth-app anew per call (the window classes send two asks and go red).
describe("L4, the client keeps no token", () => {
  it.effect.prop(
    "calls within auth-app's window send one token ask, five calls at once also one, and after the window a call asks again and is sent with the new token",
    { draw: drawn },
    ({ draw }) =>
      atStart(
        Effect.gen(function* () {
          const pair = keyAt(draw.key);

          for (const each of TIMES) {
            const calls = Effect.gen(function* () {
              yield* moveTo(each.moved);
              yield* GitHub.call(GetRepo, { params: REPO });

              // Five at once: auth-app shares one ask among them, and hands each the token it has.
              return yield* Effect.all(
                Array.from({ length: 5 }, () => GitHub.call(GetRepo, { params: REPO })),
                {
                  concurrency: "unbounded",
                },
              );
            });

            const run = yield* moveTo(0).pipe(
              Effect.andThen(
                observe(installation(draw, pair.privatePem), { appId: draw.appId, publicPem: pair.publicPem }, calls),
              ),
            );

            const asks = run.seen.filter((request) => request.route === TOKEN_ROUTE);
            const repos = run.seen.filter((request) => request.route === GetRepo.route);
            const expected = issuedToken(draw.appId, each.over ? 1 : 0);

            expect(Exit.isSuccess(run.exit), each.name).toBe(true);
            expect(asks, `${each.name}: asks`).toHaveLength(each.over ? 2 : 1);
            expect(repos, `${each.name}: six calls`).toHaveLength(6);
            expect(repos.map(tokenOf), `${each.name}: each call carries the token of the last ask`).toEqual(
              Array.from({ length: 6 }, () => expected),
            );
          }

          // Five at once on a login whose window is over: one ask among them all.
          const together = yield* moveTo(0).pipe(
            Effect.andThen(
              observe(
                installation(draw, pair.privatePem),
                { appId: draw.appId, publicPem: pair.publicPem },
                moveTo(61 * MINUTE).pipe(
                  Effect.andThen(
                    Effect.all(
                      Array.from({ length: 5 }, () => GitHub.call(GetRepo, { params: REPO })),
                      {
                        concurrency: "unbounded",
                      },
                    ),
                  ),
                ),
              ),
            ),
          );

          expect(Exit.isSuccess(together.exit), "five at once").toBe(true);
          expect(
            together.seen.filter((request) => request.route === TOKEN_ROUTE),
            "five at once share one ask",
          ).toHaveLength(2);
          expect(
            together.seen.filter((request) => request.route === GetRepo.route).map(tokenOf),
            "and each carries the new token",
          ).toEqual(Array.from({ length: 5 }, () => issuedToken(draw.appId, 1)));
        }),
      ),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});

/** The failure a run ended with, when it ended with one. */

/** A failure's LoginFailed, read through `GitHubError.reason`, with the operation it was named by. */
const loginFailed = (error: unknown) =>
  Schema.is(GitHub.GitHubError)(error) && Predicate.isTagged(error.reason, "LoginFailed")
    ? { operation: error.operation, reason: error.reason }
    : undefined;

/** Reads the cause of a LoginFailed: its tag, and its status when it has one. */
const causeOf = (failed: GitHub.LoginFailed): { readonly tag: string; readonly status: unknown } => ({
  tag: Predicate.hasProperty(failed.cause, "_tag") ? String(failed.cause._tag) : "none",
  status: Predicate.hasProperty(failed.cause, "status") ? failed.cause.status : undefined,
});

// L5. Plant: check on the first call instead of at build (every (r) class builds and goes red); map every refusal to
// `ServerError` (the 4xx classes go red); keep the SchemaError as the cause of the token route's Undecodable (the two 201
// classes go red).
describe("L5, the login is checked when it is made", () => {
  it.effect.prop(
    "an App login sends exactly one GET /app and an installation login exactly one token ask before any call; a refusal fails the login with GitHubError { operation: that route, reason: LoginFailed { login, cause: the reason the route gave } }, and nothing else is sent",
    { draw: drawn },
    ({ draw }) =>
      Effect.gen(function* () {
        const pair = keyAt(draw.key);
        const known = { appId: draw.appId, publicPem: pair.publicPem };

        // A login that passes: one request, the check, before anything is called.
        const appOk = yield* observe(app(draw, pair.privatePem), known, Effect.void);
        const installationOk = yield* observe(installation(draw, pair.privatePem), known, Effect.void);

        expect(Exit.isSuccess(appOk.exit) && Exit.isSuccess(installationOk.exit), "both pass").toBe(true);
        expect(
          appOk.seen.map((request) => request.route),
          "the App: one GET /app",
        ).toEqual([APP_ROUTE]);
        expect(
          installationOk.seen.map((request) => request.route),
          "an installation: one ask",
        ).toEqual([TOKEN_ROUTE]);

        const marker = markerOf(draw.marker, draw.length);

        // (r) Each answer GitHub may give at the check, for each login.
        for (const each of refusals(marker)) {
          const cases = [
            { login: "installation", made: installation(draw, pair.privatePem), route: TOKEN_ROUTE },
            ...(each.tokenOnly === true ? [] : [{ login: "app", made: app(draw, pair.privatePem), route: APP_ROUTE }]),
          ] as const;

          for (const one of cases) {
            const run = yield* observe(
              one.made,
              {
                ...known,
                tokenReply: () => each.reply,
                appReply: () => each.reply,
              },
              GitHub.call(GetRepo, { params: REPO }),
            );

            const failed = loginFailed(failure(run.exit));
            const label = `${one.login}, ${each.name}`;

            expect(failed?.operation, `${label}: names the check`).toBe(one.route);
            expect(failed?.reason.login, label).toBe(one.login);
            expect(failed === undefined ? undefined : causeOf(failed.reason), label).toEqual({
              tag: each.reason,
              status: each.status,
            });
            // An Undecodable answer keeps its message and drops the failure under it, which holds the answer.
            expect(
              Predicate.hasProperty(failed?.reason.cause, "cause"),
              `${label}: the cause holds no failure of its own`,
            ).toBe(false);
            expect(
              run.seen.map((request) => request.route),
              `${label}: only the check`,
            ).toEqual([one.route]);
          }
        }

        // (i) A wrong App id and (o) a key of another pair: both reach GitHub's own check, which answers 401.
        for (const each of [
          { name: "i: a wrong App id", appId: draw.appId === 10_000_000 ? 1 : draw.appId + 1, key: pair.privatePem },
          { name: "o: another pair's key", appId: draw.appId, key: otherKey(draw.key).privatePem },
        ]) {
          const logins = [
            { login: "app", made: app({ ...draw, appId: each.appId }, each.key), route: APP_ROUTE },
            {
              login: "installation",
              made: installation({ ...draw, appId: each.appId }, each.key),
              route: TOKEN_ROUTE,
            },
          ] as const;

          for (const one of logins) {
            const run = yield* observe(one.made, known, GitHub.call(GetRepo, { params: REPO }));
            const failed = loginFailed(failure(run.exit));
            const label = `${one.login}, ${each.name}`;

            expect(failed?.operation, label).toBe(one.route);
            expect(failed?.reason.login, label).toBe(one.login);
            expect(failed === undefined ? undefined : causeOf(failed.reason), label).toEqual({
              tag: "ClientError",
              status: 401,
            });
            expect(run.seen, `${label}: only the check`).toHaveLength(1);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});

/** Every text a run shows: its failure's reachable texts, the cause rendered, each span's text and each log line. */
const shown = <A, E>(run: Run<A, E>): ReadonlyArray<string> => [
  ...(Exit.isFailure(run.exit)
    ? [
        Cause.pretty(run.exit.cause),
        ...Cause.prettyErrors(run.exit.cause).map((error) => `${String(error)}\n${error.stack ?? ""}`),
        ...reachable(run.exit.cause),
      ]
    : []),
  ...run.spans.map(spanText),
  ...run.logs,
];

/** The forms of the secrets a run had: the key, each JWT and token it sent, and each token the fake gave. */
const secretsOf = (key: string, sent: ReadonlyArray<string | undefined>, extra: ReadonlyArray<string>) =>
  [...keyForms(key), ...[...sent, ...extra].flatMap((each) => (each === undefined ? [] : tokenForms(each)))].filter(
    (each) => each.length >= 8,
  );

// L5b. Plant: name the check route on a refresh (`installationToken(login, check)` in `send`), and the operation is the token
// route; hand back the token route's own error on a refresh with no LoginFailed, and the reason is the bare cause.
describe("L5b, a token ask that fails at a later call", () => {
  it.effect.prop(
    "after auth-app's window, a token ask that GitHub refuses or does not answer fails that call with GitHubError { operation: the caller's route, reason: LoginFailed { login: installation, cause: what the ask gave } }, an Undecodable cause holds no failure of its own, no secret shows, and the next call asks again and goes with the new token",
    { draw: drawn },
    ({ draw }) =>
      atStart(
        Effect.gen(function* () {
          const pair = keyAt(draw.key);
          const marker = markerOf(draw.marker, draw.length);
          const classes = [
            ...refusals(marker).map((each) => ({
              name: each.name,
              tokenReply: (index: number) => (index === 1 ? each.reply : undefined),
              unanswered: false,
              reason: each.reason,
              status: each.status,
            })),
            {
              name: "r: no answer",
              tokenReply: () => undefined,
              unanswered: true,
              reason: "Unavailable",
              status: undefined,
            },
          ];

          for (const each of classes) {
            const program = Effect.gen(function* () {
              yield* moveTo(61 * MINUTE);
              const failed = yield* Effect.exit(GitHub.call(GetRepo, { params: REPO }));
              const next = yield* GitHub.call(GetRepo, { params: REPO });

              return { failed, next };
            });

            const run = yield* moveTo(0).pipe(
              Effect.andThen(
                observe(
                  installation(draw, pair.privatePem),
                  {
                    appId: draw.appId,
                    publicPem: pair.publicPem,
                    tokenReply: (index) => each.tokenReply(index) ?? tokenOk(draw.appId, index),
                    unanswered: (route, index) => each.unanswered && route === TOKEN_ROUTE && index === 1,
                  },
                  program,
                ),
              ),
            );

            expect(Exit.isSuccess(run.exit), `${each.name}: the login and the next call succeed`).toBe(true);

            if (Exit.isSuccess(run.exit)) {
              const failed = loginFailed(failure(run.exit.value.failed));

              expect(failed?.operation, `${each.name}: names the caller's route`).toBe(GetRepo.route);
              expect(failed?.reason.login, each.name).toBe("installation");
              expect(failed === undefined ? undefined : causeOf(failed.reason), each.name).toEqual({
                tag: each.reason,
                status: each.status,
              });

              if (each.reason === "Undecodable") {
                expect(Predicate.hasProperty(failed?.reason.cause, "cause"), `${each.name}: no failure under it`).toBe(
                  false,
                );
              }

              // The failed ask is not kept: the next call asks again, and goes with the token that ask gave.
              const asks = run.seen.filter((request) => request.route === TOKEN_ROUTE);
              const repos = run.seen.filter((request) => request.route === GetRepo.route);

              expect(asks, `${each.name}: the login's ask, the failed one, and one more`).toHaveLength(3);
              expect(repos.map(tokenOf), `${each.name}: only the next call is sent`).toEqual([
                each.unanswered ? issuedToken(draw.appId, 1) : issuedToken(draw.appId, 2),
              ]);

              const secrets = secretsOf(pair.privatePem, run.seen.map(tokenOf), [
                issuedToken(draw.appId, 0),
                issuedToken(draw.appId, 2),
                `ghs_${marker}`,
                marker,
              ]);
              const texts = [...shown(run), ...shown({ ...run, exit: run.exit.value.failed })];

              expect(
                secrets.filter((secret) => texts.some((text) => text.includes(secret))),
                `${each.name}: nothing shows`,
              ).toEqual([]);
            }
          }
        }),
      ),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});

// L6. Plant: catch the signing failure and send the request with no token (the fake sees a request, and every (w) class goes red).
describe("L6, a key that cannot sign", () => {
  it.effect.prop(
    "stops the login with GitHubError { reason: LoginFailed { cause: KeyRefused } }, and the fake is sent nothing",
    { draw: drawn },
    ({ draw }) =>
      Effect.gen(function* () {
        const pair = keyAt(draw.key);

        for (const each of badKeys(markerOf(draw.marker, draw.length))) {
          for (const one of [
            { login: "app", made: app(draw, each.key), route: APP_ROUTE },
            { login: "installation", made: installation(draw, each.key), route: TOKEN_ROUTE },
          ] as const) {
            const run = yield* observe(
              one.made,
              { appId: draw.appId, publicPem: pair.publicPem },
              GitHub.call(GetRepo, { params: REPO }),
            );

            const failed = loginFailed(failure(run.exit));
            const label = `${one.login}, ${each.name}`;

            expect(failed?.operation, label).toBe(one.route);
            expect(failed?.reason.login, label).toBe(one.login);
            expect(failed?.reason.cause, `${label}: KeyRefused`).toBeInstanceOf(GitHub.KeyRefused);
            expect(run.seen, `${label}: nothing sent`).toEqual([]);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});

/** A 401 that is not about time: GitHub's answer to a token it does not take. */
const BAD_CREDENTIALS = refusedWith("Bad credentials");

/**
 * Runs `before`, then `program` in a fiber of its own; once `route` has been sent `count` times, moves `Clock` a second at a time,
 * each move waking every wait in order at its own time, and gives how `program` ended. A program still sending 30 seconds on is
 * stopped, and ends as a defect that says so. After its first send of `route`, `program` may wait only on `Clock`: auth-app's
 * Promise is not waited for by a move of `TestClock`.
 */
const driven = <A, E>(
  sent: Queue.Queue<string>,
  route: string,
  before: Effect.Effect<void>,
  program: Effect.Effect<A, E, GitHub.GitHub>,
  count = 1,
) =>
  Effect.gen(function* () {
    yield* before;
    const fiber = yield* Effect.forkChild(program);

    yield* untilSent(sent, route, count);

    for (let second = 0; second < 30; second += 1) {
      yield* TestClock.adjust("1 second");

      const exit = fiber.pollUnsafe();

      if (exit !== undefined) {
        return exit;
      }
    }

    yield* Fiber.interrupt(fiber);

    return Exit.die(`${route} was still being sent 30 seconds on`);
  });

/** A run whose program gave an Exit of its own, read as having ended with that Exit. */
const ended = <A, E, E2>(run: Run<Exit.Exit<A, E>, E2>): Run<unknown, unknown> =>
  Exit.isSuccess(run.exit) ? { ...run, exit: run.exit.value } : run;

// L7. Plant: put the request's token in a span attribute (the success run goes red). The plan's other plant, keeping the
// SchemaError under the token route's Undecodable, cannot turn this red on effect 4.1.3, whose SchemaError holds no value of
// the answer where `reachable` reads; L5 holds that the SchemaError is dropped. Ticket 2700's four runs, the skew resend and
// the 401 resend, each succeeding and each failing, reach the branches the resends take.
describe("L7, no secret shows", () => {
  it.effect.prop(
    "no form of the key, a JWT or a token is in a failure's reachable texts, its rendered cause, any span or any log line, on success and on each failure, the two resends' included",
    { draw: drawn },
    ({ draw }) =>
      atStart(
        Effect.gen(function* () {
          const pair = keyAt(draw.key);
          const marker = markerOf(draw.marker, draw.length);
          const known = { appId: draw.appId, publicPem: pair.publicPem };
          const program = Effect.all([
            GitHub.call(GetRepo, { params: REPO }),
            GitHub.call(FindInstallation, { params: REPO }),
          ]);

          const runs: Array<{ readonly name: string; readonly key: string; readonly run: Run<unknown, unknown> }> = [
            {
              name: "a success, as an installation",
              key: pair.privatePem,
              run: yield* observe(installation(draw, pair.privatePem), known, program),
            },
            {
              name: "a success, as the App",
              key: pair.privatePem,
              run: yield* observe(app(draw, pair.privatePem), known, program),
            },
            {
              name: "o: another pair's key",
              key: otherKey(draw.key).privatePem,
              run: yield* observe(installation(draw, otherKey(draw.key).privatePem), known, program),
            },
          ];

          for (const each of refusals(marker)) {
            runs.push({
              name: each.name,
              key: pair.privatePem,
              run: yield* observe(
                installation(draw, pair.privatePem),
                { ...known, tokenReply: () => each.reply },
                program,
              ),
            });
          }

          for (const each of badKeys(marker)) {
            runs.push({ name: each.name, key: each.key, run: yield* observe(app(draw, each.key), known, program) });
          }

          // Our clock two minutes fast: every JWT request is refused for its time, then sent again on GitHub's clock.
          const resends = [
            {
              name: "a skew resend that succeeds",
              run: yield* observe(
                installation(draw, pair.privatePem),
                { ...known, github: { offset: () => -120, says: "iat" } },
                program,
              ),
            },
            {
              name: "a skew resend refused again",
              run: yield* observe(
                installation(draw, pair.privatePem),
                {
                  ...known,
                  github: {
                    offset: (route, index) => (route === TOKEN_ROUTE && index > 0 ? -1120 : -120),
                    says: "iat",
                  },
                },
                program,
              ),
            },
            ...(yield* Effect.forEach(
              [
                { name: "a 401 resend that succeeds", answers: 1 },
                { name: "401s until past the window", answers: Number.POSITIVE_INFINITY },
              ],
              (each) =>
                Effect.gen(function* () {
                  const sent = yield* Queue.unbounded<string>();
                  // One call: after its first send, the driven program may wait only on `Clock`, never on auth-app.
                  const run = yield* bothTo(0).pipe(
                    Effect.andThen(
                      observe(
                        installation(draw, pair.privatePem),
                        {
                          ...known,
                          sent,
                          routeReply: (route, index) =>
                            route === GetRepo.route && index < each.answers ? BAD_CREDENTIALS : undefined,
                        },
                        driven(sent, GetRepo.route, Effect.void, GitHub.call(GetRepo, { params: REPO })),
                      ),
                    ),
                  );

                  return { name: each.name, run: ended(run) };
                }),
            )),
          ];

          expect(
            resends.map((each) => Exit.isSuccess(each.run.exit)),
            "each resend run ends as it must",
          ).toEqual([true, false, true, false]);

          runs.push(...resends.map((each) => ({ ...each, key: pair.privatePem })));

          expect(
            runs.slice(0, 2).map((each) => Exit.isSuccess(each.run.exit)),
            "the two successes succeed",
          ).toEqual([true, true]);

          for (const each of runs) {
            const sent = each.run.seen.map(tokenOf);
            const secrets = secretsOf(each.key, sent, [issuedToken(draw.appId, 0), `ghs_${marker}`, marker]);
            const texts = shown(each.run);

            expect(
              secrets.filter((secret) => texts.some((text) => text.includes(secret))),
              `${each.name}: nothing shows`,
            ).toEqual([]);
          }
        }),
      ),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});

// L8. Plant: send the app route with the login's token (the fake sees a request, and it goes red).
describe("L8, a plain token on an App route", () => {
  it.effect.prop(
    "a Token login on an auth: app route dies naming the route and never the token, and sends nothing; a per-call token cast onto an auth: app route dies the same way",
    { draw: drawn },
    ({ draw }) =>
      Effect.gen(function* () {
        const token = `ghp_${markerOf(draw.marker, draw.length)}`;
        const pair = keyAt(draw.key);
        const known = { appId: draw.appId, publicPem: pair.publicPem };

        const runs = [
          {
            name: "a Token login",
            run: yield* observe(
              new Login.Token({ token: Redacted.make(token) }),
              known,
              GitHub.call(FindInstallation, { params: REPO }),
            ),
            sent: 0,
          },
          ...(yield* Effect.forEach(
            [
              new Login.Token({ token: Redacted.make(`${token}x`) }),
              app(draw, pair.privatePem),
              installation(draw, pair.privatePem),
            ],
            (login) =>
              Effect.map(
                observe(
                  login,
                  known,
                  GitHub.call(FindInstallation, { params: REPO }, untyped({ token: Redacted.make(token) })),
                ),
                (run) => ({
                  name: `a per-call token cast past the types, ${login._tag}`,
                  run,
                  sent: login._tag === "Token" ? 0 : 1,
                }),
              ),
          )),
        ];

        for (const each of runs) {
          expect(Exit.isFailure(each.run.exit) && Cause.hasDies(each.run.exit.cause), `${each.name}: dies`).toBe(true);

          // The check of an App or installation login is sent at build; the call itself sends nothing.
          expect(
            each.run.seen.filter((request) => request.route === FindInstallation.route),
            `${each.name}: nothing sent`,
          ).toEqual([]);
          expect(each.run.seen, `${each.name}: only the check`).toHaveLength(each.sent);

          if (Exit.isFailure(each.run.exit)) {
            const rendered = Cause.pretty(each.run.exit.cause);

            expect(rendered, `${each.name}: names the route`).toContain(FindInstallation.route);

            for (const form of tokenForms(token)) {
              expect(rendered, `${each.name}: shows ${form}`).not.toContain(form);
            }
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

const SKEW = "kalfa.github.skew";

const RETRIES = "kalfa.github.retries";

/** Every value a run's spans give `key`, in the order the spans were made. */
const attributeOf = <A, E>(run: Run<A, E>, key: string): ReadonlyArray<unknown> =>
  run.spans.flatMap((span) => (span.attributes.has(key) ? [span.attributes.get(key)] : []));

/** How a call failed, read whole: the route it names, the login when it is a LoginFailed, and the reason's tag and status. */
const refusalOf = (exit: Exit.Exit<unknown, unknown>) => {
  const held = failure(exit);

  if (!Schema.is(GitHub.GitHubError)(held)) {
    return undefined;
  }

  const reason = held.reason;
  const under: unknown = Predicate.isTagged(reason, "LoginFailed") ? reason.cause : reason;

  return {
    operation: held.operation,
    login: Predicate.isTagged(reason, "LoginFailed") ? reason.login : undefined,
    tag: Predicate.hasProperty(under, "_tag") ? String(under._tag) : "none",
    status: Predicate.hasProperty(under, "status") ? under.status : undefined,
  };
};

/** (j) One place a JWT goes: the login, what runs after it, the JWT request, and how a refusal of it fails the run. */
interface Place {
  readonly name: string;
  readonly login: Login.App | Login.Installation;
  readonly program: Effect.Effect<unknown, GitHub.GitHubError | GitHub.RateLimited, GitHub.GitHub>;
  /** The JWT request: its route, and its place among the requests for that route. */
  readonly route: string;
  readonly index: number;
  /** When it is signed, in ms after `START`. */
  readonly signedAt: number;
  readonly fails: { readonly operation: string; readonly login?: "app" | "installation" };
}

/** (j) Each place a JWT goes, every run, with both clocks `shift` ms after `START` and after the refresh. */
const jwtPlaces = (asApp: Login.App, asInstallation: Login.Installation, shift = 0): ReadonlyArray<Place> => [
  {
    name: "j: GET /app at build",
    login: asApp,
    program: Effect.void,
    route: APP_ROUTE,
    index: 0,
    signedAt: shift,
    fails: { operation: APP_ROUTE, login: "app" },
  },
  {
    name: "j: the token ask at build",
    login: asInstallation,
    program: Effect.void,
    route: TOKEN_ROUTE,
    index: 0,
    signedAt: shift,
    fails: { operation: TOKEN_ROUTE, login: "installation" },
  },
  {
    name: "j: a token ask at a refresh",
    login: asInstallation,
    program: bothTo(61 * MINUTE + shift).pipe(Effect.andThen(GitHub.call(GetRepo, { params: REPO }))),
    route: TOKEN_ROUTE,
    index: 1,
    signedAt: 61 * MINUTE + shift,
    fails: { operation: GetRepo.route, login: "installation" },
  },
  {
    name: "j: an auth: app route on an installation login",
    login: asInstallation,
    program: GitHub.call(FindInstallation, { params: REPO }),
    route: FindInstallation.route,
    index: 0,
    signedAt: shift,
    fails: { operation: FindInstallation.route },
  },
  {
    name: "j: a login route on an App login",
    login: asApp,
    program: GitHub.call(GetRepo, { params: REPO }),
    route: GetRepo.route,
    index: 0,
    signedAt: shift,
    fails: { operation: GetRepo.route },
  },
];

// L9. Plants: resend on every 401 (the q classes send twice); resend only a login route, not an Auth.App one (the token ask
// classes send once); sign the resend with plain `jwt()` (refused again); flip the difference's sign, or keep it in ms (refused
// again); resend while refused (g sees three sends); take a missing date as 0 (d sends twice); resend a token request (the "no
// JWT" classes send twice); annotate the skew on every JWT request (the within class has one); match only a 401 (the 400, 403
// and 422 classes send once); drop the 400-or-more check (the 2xx class sends twice); round our now instead of flooring it (the
// 600 ms classes sign a second off).
describe("L9, a JWT GitHub refuses for its time", () => {
  it.effect.prop(
    "a JWT request GitHub refuses with a skew text and a readable date is sent exactly once more, with a JWT that verifies, whose iss is the App id, whose iat is GitHub's now less 30 and whose exp is iat plus 600, and the call succeeds with kalfa.github.skew on its span; with no or an unreadable date, a 401 not about time, or a request sent with a token, it is sent once and fails with GitHub's 401; a resend refused again is not sent a third time; within the edges, one send",
    { draw: drawn, fast: between(-86_400, -31), slow: between(570, 86_400), within: between(-30, 569) },
    ({ draw, fast, slow, within }) =>
      atStart(
        Effect.gen(function* () {
          const pair = keyAt(draw.key);
          const known = { appId: draw.appId, publicPem: pair.publicPem };
          const places = jwtPlaces(app(draw, pair.privatePem), installation(draw, pair.privatePem));

          // (c) and (m): GitHub's clock from ours, each class and edge every run, with each skew text GitHub sends.
          const clocks = [
            { name: "c: ours fast, the iat text", offset: fast, says: "iat", refused: true },
            { name: "c: ours fast, the too far text", offset: fast, says: "exp-far", refused: true },
            { name: "c: ours slow, the numeric value text", offset: slow, says: "iat", refused: true },
            { name: "c: the edge -31", offset: -31, says: "iat", refused: true },
            { name: "c: the edge 570", offset: 570, says: "iat", refused: true },
            { name: "c: within", offset: within, says: "iat", refused: false },
            { name: "c: the edge -30", offset: -30, says: "iat", refused: false },
            { name: "c: the edge 569", offset: 569, says: "iat", refused: false },
          ] as const;

          const once = (place: Place, options: Partial<FakeOptions>, from = 0) =>
            bothTo(from).pipe(Effect.andThen(observe(place.login, { ...known, ...options }, place.program)));

          for (const place of places) {
            const sentTo = <A, E>(run: Run<A, E>) =>
              run.seen.filter((request) => request.route === place.route).slice(place.index);

            /** GitHub's clock is off by `first` for the place's request, and by `then` for the ones after it. */
            const off = (first: number, then: number, says: "iat" | "exp-far" = "iat") => ({
              offset: (route: string, index: number) =>
                route !== place.route || index < place.index ? 0 : index === place.index ? first : then,
              says,
            });

            /** The place's request gets `reply` in place of the fake's own. */
            const answered = (reply: ReturnType<typeof refusedWith>) => (route: string, index: number) =>
              route === place.route && index === place.index ? reply : undefined;

            for (const clock of clocks) {
              const run = yield* once(place, { github: off(clock.offset, clock.offset, clock.says) });
              const label = `${place.name}, ${clock.name}`;
              const sends = sentTo(run);

              expect(Exit.isSuccess(run.exit), `${label}: succeeds`).toBe(true);
              expect(sends, `${label}: sends`).toHaveLength(clock.refused ? 2 : 1);
              expect(attributeOf(run, SKEW), `${label}: the skew on the span`).toEqual(
                clock.refused ? [clock.offset] : [],
              );

              if (clock.refused) {
                const jwt = readJwt(tokenOf(sends[1]) ?? "", pair.publicPem);
                const iat = Math.floor((START + place.signedAt) / 1000) + clock.offset - 30;

                expect(
                  jwt === undefined
                    ? undefined
                    : { verified: jwt.verified, iss: jwt.claims.iss, iat: jwt.claims.iat, exp: jwt.claims.exp },
                  `${label}: the resend's JWT`,
                ).toEqual({ verified: true, iss: draw.appId, iat, exp: iat + 600 });
              }
            }

            // (d) no time to read, (q) a 401 not about time, and (g) a resend GitHub refuses again: no more sends.
            const failing: ReadonlyArray<{
              readonly name: string;
              readonly options: Partial<FakeOptions>;
              readonly sends: number;
              readonly skew?: number;
            }> = [
              { name: "d: no date", options: { github: off(fast, fast), date: "absent" }, sends: 1 },
              {
                name: "d: a date that does not read",
                options: { github: off(fast, fast), date: "unreadable" },
                sends: 1,
              },
              {
                name: "q: A JSON web token could not be decoded",
                options: { routeReply: answered(refusedWith("A JSON web token could not be decoded")) },
                sends: 1,
              },
              { name: "q: Bad credentials", options: { routeReply: answered(BAD_CREDENTIALS) }, sends: 1 },
              {
                name: "g: ours fast, refused again",
                options: { github: off(fast, fast - 1000) },
                sends: 2,
                skew: fast,
              },
              {
                name: "g: ours slow, refused again",
                options: { github: off(slow, slow + 1000) },
                sends: 2,
                skew: slow,
              },
            ];

            for (const each of failing) {
              const run = yield* once(place, each.options);
              const label = `${place.name}, ${each.name}`;

              expect(sentTo(run), `${label}: sends`).toHaveLength(each.sends);
              expect(refusalOf(run.exit), `${label}: GitHub's 401`).toEqual({
                operation: place.fails.operation,
                login: place.fails.login,
                tag: "ClientError",
                status: 401,
              });
              expect(attributeOf(run, SKEW), `${label}: the skew on the span`).toEqual(
                each.skew === undefined ? [] : [each.skew],
              );
            }

            // (q) A skew text inside a longer sentence is still one: sent once more, on GitHub's clock, which is ours here.
            const inSentence = yield* once(place, {
              routeReply: answered(refusedWith(`GitHub says: ${SKEW_TEXTS.iat}, and so on.`)),
            });

            expect(Exit.isSuccess(inSentence.exit), `${place.name}, q: in a sentence, succeeds`).toBe(true);
            expect(sentTo(inSentence), `${place.name}, q: in a sentence, sends`).toHaveLength(2);
            expect(attributeOf(inSentence, SKEW), `${place.name}, q: in a sentence, the skew`).toEqual([0]);

            // (q) A skew text at any status of 400 or more is one, as `@octokit/request` throws for each: sent once more.
            for (const status of [400, 403, 422]) {
              const run = yield* once(place, { routeReply: answered(refusedWith(SKEW_TEXTS.iat, status)) });
              const label = `${place.name}, q: a skew text at ${status}`;

              expect(Exit.isSuccess(run.exit), `${label}: succeeds`).toBe(true);
              expect(sentTo(run), `${label}: sends`).toHaveLength(2);
              expect(attributeOf(run, SKEW), `${label}: the skew`).toEqual([0]);
            }

            // (q) A 2xx whose body holds a skew text as its message is an answer, not a refusal: sent once.
            const answer2xx = yield* once(place, {
              routeReply: answered(
                place.route === TOKEN_ROUTE
                  ? json(
                      {
                        token: issuedToken(draw.appId, place.index),
                        expires_at: "2026-12-01T00:00:00Z",
                        message: SKEW_TEXTS.iat,
                      },
                      201,
                    )
                  : json({ id: 1296269, slug: "an-app", message: SKEW_TEXTS.iat }, 200),
              ),
            });

            expect(Exit.isSuccess(answer2xx.exit), `${place.name}, q: a 2xx with a skew text, succeeds`).toBe(true);
            expect(sentTo(answer2xx), `${place.name}, q: a 2xx with a skew text, sends`).toHaveLength(1);
            expect(attributeOf(answer2xx, SKEW), `${place.name}, q: a 2xx with a skew text, no skew`).toEqual([]);
          }

          // (c) Both clocks 600 ms past a whole second: the difference is taken between whole seconds, each floored, as auth-app's
          // `Date.parse(new Date().toString())` drops the milliseconds, and the resend is signed on that floored second.
          for (const place of jwtPlaces(app(draw, pair.privatePem), installation(draw, pair.privatePem), 600)) {
            for (const clock of [
              { name: "c: ours fast, at 600 ms", offset: fast },
              { name: "c: ours slow, at 600 ms", offset: slow },
            ]) {
              const run = yield* once(
                place,
                {
                  github: {
                    offset: (route, index) => (route === place.route && index >= place.index ? clock.offset : 0),
                    says: "iat",
                  },
                },
                600,
              );
              const label = `${place.name}, ${clock.name}`;
              const sends = run.seen.filter((request) => request.route === place.route).slice(place.index);
              const jwt = readJwt(tokenOf(sends[1]) ?? "", pair.publicPem);
              const iat = Math.floor((START + place.signedAt) / 1000) + clock.offset - 30;

              expect(Exit.isSuccess(run.exit), `${label}: succeeds`).toBe(true);
              expect(sends, `${label}: sends`).toHaveLength(2);
              expect(attributeOf(run, SKEW), `${label}: the skew on the span`).toEqual([clock.offset]);
              expect(jwt?.claims.iat, `${label}: the resend's iat`).toBe(iat);
            }
          }

          // (j) Where no JWT goes: a skew text with a readable date is GitHub's answer to the token, and is sent once.
          const perCall = { token: Redacted.make(`ghp_${markerOf(draw.marker, draw.length)}`) };

          for (const each of [
            {
              name: "j: a login route on an installation login, past the 401 window",
              login: installation(draw, pair.privatePem),
              program: clockTo(6000).pipe(Effect.andThen(GitHub.call(GetRepo, { params: REPO }))),
            },
            {
              name: "j: a call's own token, on an installation login",
              login: installation(draw, pair.privatePem),
              program: GitHub.call(GetRepo, { params: REPO }, perCall),
            },
            {
              name: "j: a call's own token, on an App login",
              login: app(draw, pair.privatePem),
              program: GitHub.call(GetRepo, { params: REPO }, perCall),
            },
          ]) {
            const run = yield* bothTo(0).pipe(
              Effect.andThen(
                observe(
                  each.login,
                  {
                    ...known,
                    routeReply: (route) => (route === GetRepo.route ? refusedWith(SKEW_TEXTS.iat) : undefined),
                  },
                  each.program,
                ),
              ),
            );

            expect(
              run.seen.filter((request) => request.route === GetRepo.route),
              `${each.name}: sends`,
            ).toHaveLength(1);
            expect(refusalOf(run.exit), `${each.name}: GitHub's 401`).toEqual({
              operation: GetRepo.route,
              login: undefined,
              tag: "ClientError",
              status: 401,
            });
            expect(attributeOf(run, SKEW), `${each.name}: no skew`).toEqual([]);
          }
        }),
      ),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});

// L10. Plants: drop the window check (the 5,000 and 6,000 ms classes resend); use <= 5,000 (the 5,000 ms class resends);
// measure the age after the reply (the 4,500 + 600 pair stops early); wait a fixed 1 s (the third try is early); read now from
// Date (Date stays at START, so the 6,000 ms class resends); measure from the login's first token (the refresh class stops at
// once); resend any 4xx (v: 403 sends twice); retry the wire's failure (v: no answer sends three times); ask auth-app with
// `refresh: true` on a 401 (a token ask shows); resend an x route (it sends twice); annotate retries as 0 (the classes with no
// retry carry it).
describe("L10, a new token's first 401", () => {
  it.effect.prop(
    "a request sent with the installation token is sent again on a 401 exactly at the times auth-app's loop gives, only while each try starts under 5,000 ms after the token's createdAt, with the same token and no token ask; the call ends with the first non-401, GitHub's 401 after the last try, or the wire's failure, and kalfa.github.retries is the tries less one when above 0; five calls at once each send twice",
    { draw: drawn, age: between(0, 7000), answers: between(0, 5), delay: between(0, 900) },
    ({ draw, age, answers, delay }) =>
      atStart(
        Effect.gen(function* () {
          const pair = keyAt(draw.key);
          const known = { appId: draw.appId, publicPem: pair.publicPem };
          const ALWAYS = Number.POSITIVE_INFINITY;

          // (e) the first try's age, (h) how many 401s come first, and (l) how long each reply takes.
          const ages = [
            { name: `e: ${age} ms`, age, refresh: false },
            { name: "e: 0 ms", age: 0, refresh: false },
            { name: "e: 4,999 ms", age: 4999, refresh: false },
            { name: "e: 5,000 ms", age: 5000, refresh: false },
            { name: "e: 6,000 ms", age: 6000, refresh: false },
            { name: "e: a refresh at 61 minutes, a new token", age: 0, refresh: true },
          ];

          const cases = [
            ...ages.flatMap((e) =>
              [
                { name: `h: ${answers}`, answers },
                { name: "h: always", answers: ALWAYS },
              ].map((h) => ({ ...e, name: `${e.name}, ${h.name}, l: ${delay} ms`, answers: h.answers, delay })),
            ),
            { name: "l: age 4,500 ms, each reply 600 ms", age: 4500, refresh: false, answers: ALWAYS, delay: 600 },
          ];

          /** Logs in at START, then runs `program` driven past its waits; each GetRepo request gets `reply` when it gives one. */
          const runWith = <A, E>(
            login: Login.App | Login.Installation,
            options: Partial<FakeOptions>,
            route: string,
            before: Effect.Effect<void>,
            program: Effect.Effect<A, E, GitHub.GitHub>,
            count = 1,
          ) =>
            Effect.gen(function* () {
              const sent = yield* Queue.unbounded<string>();

              return yield* bothTo(0).pipe(
                Effect.andThen(
                  observe(login, { ...known, ...options, sent }, driven(sent, route, before, program, count)),
                ),
              );
            });

          for (const each of cases) {
            const run = yield* runWith(
              installation(draw, pair.privatePem),
              {
                routeReply: (route, index) =>
                  route === GetRepo.route && index < each.answers ? BAD_CREDENTIALS : undefined,
                delay: (route) => (route === GetRepo.route ? each.delay : undefined),
              },
              GetRepo.route,
              each.refresh ? bothTo(61 * MINUTE) : clockTo(each.age),
              GitHub.call(GetRepo, { params: REPO }),
            );

            const from = START + (each.refresh ? 61 * MINUTE : 0);
            const times = replicationTimes(each.age, each.delay, each.answers);
            const repos = run.seen.flatMap((request, at) => (request.route === GetRepo.route ? [at] : []));
            const call: Exit.Exit<unknown, unknown> = Exit.isSuccess(run.exit) ? run.exit.value : run.exit;

            expect(Exit.isSuccess(run.exit), `${each.name}: the login succeeds`).toBe(true);
            expect(
              repos.map((at) => (run.at[at] ?? Number.NaN) - from),
              `${each.name}: the times each try starts`,
            ).toEqual(times);
            expect(
              repos.map((at) => tokenOf(run.seen[at])),
              `${each.name}: every try carries the same token`,
            ).toEqual(times.map(() => issuedToken(draw.appId, each.refresh ? 1 : 0)));
            expect(
              run.seen.filter((request) => request.route === TOKEN_ROUTE),
              `${each.name}: no token ask but the login's and the refresh's`,
            ).toHaveLength(each.refresh ? 2 : 1);

            if (times.length > each.answers) {
              expect(Exit.isSuccess(call), `${each.name}: ends with the first non-401`).toBe(true);
            } else {
              expect(refusalOf(call), `${each.name}: ends with GitHub's 401`).toEqual({
                operation: GetRepo.route,
                login: undefined,
                tag: "ClientError",
                status: 401,
              });
            }

            expect(attributeOf(run, RETRIES), `${each.name}: the retries on the span`).toEqual(
              times.length > 1 ? [times.length - 1] : [],
            );
          }

          // (v) Other answers inside the window, and (x) routes that never get the 401 resend: each ends with its first answer,
          // but a 401 the wire then fails to answer, which ends with the wire's failure.
          const repoAt = (reply: GitHub.Reply) => (route: string, index: number) =>
            route === GetRepo.route && index === 0 ? reply : undefined;
          const perCall = { token: Redacted.make(`ghp_${markerOf(draw.marker, draw.length)}`) };
          const once: ReadonlyArray<{
            readonly name: string;
            readonly login: Login.App | Login.Installation;
            readonly options: Partial<FakeOptions>;
            readonly route: string;
            readonly program: Effect.Effect<unknown, GitHub.GitHubError | GitHub.RateLimited, GitHub.GitHub>;
            readonly sends: number;
            readonly ends: { readonly tag: string; readonly status?: number };
          }> = [
            ...[403, 404, 422].map((status) => ({
              name: `v: ${status}`,
              login: installation(draw, pair.privatePem),
              options: { routeReply: repoAt(refusedWith(`refused ${status}`, status)) },
              route: GetRepo.route,
              program: GitHub.call(GetRepo, { params: REPO }),
              sends: 1,
              ends: { tag: "ClientError", status },
            })),
            {
              name: "v: a 401, then no answer",
              login: installation(draw, pair.privatePem),
              options: {
                routeReply: repoAt(BAD_CREDENTIALS),
                unanswered: (route, index) => route === GetRepo.route && index === 1,
              },
              route: GetRepo.route,
              program: GitHub.call(GetRepo, { params: REPO }),
              sends: 2,
              ends: { tag: "Unavailable" },
            },
            {
              name: "x: a call's own token",
              login: installation(draw, pair.privatePem),
              options: { routeReply: repoAt(BAD_CREDENTIALS) },
              route: GetRepo.route,
              program: GitHub.call(GetRepo, { params: REPO }, perCall),
              sends: 1,
              ends: { tag: "ClientError", status: 401 },
            },
            {
              name: "x: an auth: none route",
              login: installation(draw, pair.privatePem),
              options: { routeReply: (route) => (route === Zen.route ? BAD_CREDENTIALS : undefined) },
              route: Zen.route,
              program: GitHub.call(Zen, {}),
              sends: 1,
              ends: { tag: "ClientError", status: 401 },
            },
            {
              name: "x: an auth: app route on an installation login",
              login: installation(draw, pair.privatePem),
              options: { routeReply: (route) => (route === FindInstallation.route ? BAD_CREDENTIALS : undefined) },
              route: FindInstallation.route,
              program: GitHub.call(FindInstallation, { params: REPO }),
              sends: 1,
              ends: { tag: "ClientError", status: 401 },
            },
            {
              name: "x: a login route on an App login",
              login: app(draw, pair.privatePem),
              options: { routeReply: repoAt(BAD_CREDENTIALS) },
              route: GetRepo.route,
              program: GitHub.call(GetRepo, { params: REPO }),
              sends: 1,
              ends: { tag: "ClientError", status: 401 },
            },
          ];

          for (const each of once) {
            const run = yield* runWith(each.login, each.options, each.route, Effect.void, each.program);

            expect(
              run.seen.filter((request) => request.route === each.route),
              `${each.name}: sends`,
            ).toHaveLength(each.sends);
            expect(refusalOf(Exit.isSuccess(run.exit) ? run.exit.value : run.exit), `${each.name}: ends`).toEqual({
              operation: each.route,
              login: undefined,
              status: undefined,
              ...each.ends,
            });
            expect(attributeOf(run, RETRIES), `${each.name}: the retries on the span`).toEqual(
              each.sends > 1 ? [each.sends - 1] : [],
            );
          }

          // (f) Five calls at once, each meeting one 401 at age 0: each sends twice, and none asks for a token.
          const five = yield* runWith(
            installation(draw, pair.privatePem),
            { routeReply: (route, index) => (route === GetRepo.route && index < 5 ? BAD_CREDENTIALS : undefined) },
            GetRepo.route,
            Effect.void,
            Effect.all(
              Array.from({ length: 5 }, () => GitHub.call(GetRepo, { params: REPO })),
              { concurrency: "unbounded" },
            ),
            5,
          );

          expect(Exit.isSuccess(five.exit) && Exit.isSuccess(five.exit.value), "f: the five succeed").toBe(true);
          expect(
            five.seen.flatMap((request, at) =>
              request.route === GetRepo.route ? [(five.at[at] ?? Number.NaN) - START] : [],
            ),
            "f: each sends at 0, and again a second later",
          ).toEqual([0, 0, 0, 0, 0, 1000, 1000, 1000, 1000, 1000]);
          expect(
            five.seen.filter((request) => request.route === TOKEN_ROUTE),
            "f: only the login's token ask",
          ).toHaveLength(1);
          expect(attributeOf(five, RETRIES), "f: one retry each").toEqual([1, 1, 1, 1, 1]);
        }),
      ),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});
