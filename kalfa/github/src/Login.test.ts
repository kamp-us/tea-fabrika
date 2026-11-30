// L1 to L8, the App and installation logins (ticket 2661): who each route is sent as, the token ask and its narrowing, the token
// auth-app keeps and renews, the check at build, a key that cannot sign, what never shows, and a plain token on an App route.
// Each runs the real `logIn` over the fake GitHub of Login.test-support.ts, which sits on `GitHubTest.layer`, with throwaway
// keys made when the file loads. Nothing reaches the network. The live Layer's half is H11 (GitHubLive.test.ts), and workerd's
// is W1 and W2 (Login.integration.test.ts).
import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Predicate, Redacted, Schema } from "effect";
import { vi } from "vitest";
import { failure, reachable, SEED, spanText, tokenForms, untyped } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import {
  app,
  APP_ROUTE,
  badKeys,
  drawn,
  FindInstallation,
  GetRepo,
  installation,
  issuedToken,
  keyAt,
  keyForms,
  markerOf,
  narrowings,
  observe,
  otherKey,
  readJwt,
  refusals,
  REPO,
  type Run,
  TOKEN_ROUTE,
  tokenOf,
  tokenOk,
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

const MINUTE = 60_000;

/** (t) How far the clock moves after the login, and whether auth-app's window of 59 minutes is over by then. */
const TIMES = [
  { name: "t: no time", moved: 0, over: false },
  { name: "t: 30 minutes", moved: 30 * MINUTE, over: false },
  { name: "t: 59 minutes less 1 second", moved: 59 * MINUTE - 1000, over: false },
  { name: "t: 59 minutes and 1 second", moved: 59 * MINUTE + 1000, over: true },
  { name: "t: 61 minutes", moved: 61 * MINUTE, over: true },
] as const;

const START = Date.UTC(2026, 10, 30, 9, 0, 0);

/** Runs `effect` with only `Date` faked, at `START`; `moved` is read by the effect itself. */
const atStart = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(START);
    }),
    () => effect,
    () => Effect.sync(() => vi.useRealTimers()),
  );

const moveTo = (moved: number) => Effect.sync(() => vi.setSystemTime(START + moved));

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
                    tokenUnanswered: (index) => each.unanswered && index === 1,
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

// L7. Plant: put the request's token in a span attribute (the success run goes red). The plan's other plant, keeping the
// SchemaError under the token route's Undecodable, cannot turn this red on effect 4.1.3, whose SchemaError holds no value of
// the answer where `reachable` reads; L5 holds that the SchemaError is dropped.
describe("L7, no secret shows", () => {
  it.effect.prop(
    "no form of the key, a JWT or a token is in a failure's reachable texts, its rendered cause, any span or any log line, on success and on each failure",
    { draw: drawn },
    ({ draw }) =>
      Effect.gen(function* () {
        const pair = keyAt(draw.key);
        const marker = markerOf(draw.marker, draw.length);
        const known = { appId: draw.appId, publicPem: pair.publicPem };
        const program = Effect.all([
          GitHub.call(GetRepo, { params: REPO }),
          GitHub.call(FindInstallation, { params: REPO }),
        ]);

        const runs = [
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
