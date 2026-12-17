// N1 to N8: `GitHubTest.httpClient`, the stand-in for the HTTP client under the live Layer (ticket 2889). Each law runs the real
// live client and the real auth-app over the stand-in, through `GitHub.call`, `GitHub.pages` and the Layer's build. It runs in
// memory: nothing listens. The type law N9 is in TestGitHub.types.test.ts, and W8, the same in workerd, in Login.integration.test.ts.
import { assert, describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Predicate, Redacted } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { between, failure, SEED, word, Zen } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { issuedToken, keyAt, keyForms, otherKey, readJwt } from "./Login.test-support.ts";
import * as Login from "./Login.ts";
import * as GitHubTest from "./TestGitHub.ts";
import {
  appDraws,
  asText,
  bearerOf,
  CompareJoined,
  CompareSplit,
  diedWith,
  enterprise,
  GetRepo,
  jwtClasses,
  ListPulls,
  liveOver,
  loginAnswers,
  marked,
  outcome,
  outside,
  PullFiles,
  recorded,
  sameCases,
  sameDraws,
  shown,
  tokenLogin,
  tokenText,
  UserById,
  UserRepos,
  windows,
} from "./TestHttpClient.test-support.ts";

/** GitHub's words for a JWT it does not take, as the stand-in answers them. */
const UNDECODED = "A JSON web token could not be decoded";

/** An answer for the repository that counts its runs. */
const repoAnswer = (runs: { count: number }): GitHubTest.Answer => ({
  route: GetRepo.route,
  reply: () => {
    runs.count += 1;

    return {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ id: runs.count }),
    };
  },
});

/** A JWT: a bearer with exactly two dots. */
const isJwt = (bearer: string | undefined): bearer is string =>
  bearer !== undefined && bearer.split(".").length === 3;

/** The status and message of a `ClientError` a run failed with, or `undefined` for any other end. */
const refusal = <A>(exit: Exit.Exit<A, GitHub.GitHubError | GitHub.RateLimited>) => {
  const error = failure(exit);

  return error !== undefined &&
    Predicate.isTagged(error, "GitHubError") &&
    Predicate.isTagged(error.reason, "ClientError")
    ? { status: error.reason.status, message: error.reason.message }
    : undefined;
};

/** The login, the cause's tag and the cause's status of a `LoginFailed` a run failed with. */
const loginFailure = <A>(exit: Exit.Exit<A, GitHub.GitHubError | GitHub.RateLimited>) => {
  const error = failure(exit);

  if (
    !Predicate.isTagged(error, "GitHubError") ||
    !Predicate.isTagged(error.reason, "LoginFailed")
  ) {
    return undefined;
  }

  const cause = error.reason.cause;

  return {
    login: error.reason.login,
    cause: Predicate.hasProperty(cause, "_tag") ? cause._tag : undefined,
    status: Predicate.hasProperty(cause, "status") ? cause.status : undefined,
  };
};

// N1. Plant: read the query with `Object.fromEntries` (q2, q3); match before `decodeURIComponent` (s); drop the body when it is
// `null` or `{}` (b); turn a 204's empty text into a `""` body (r3); leave out `accept` (r4).
describe("N1, the same as the fake", () => {
  it.effect.prop(
    "N1: for every class of path value, query, payload and reply, call and pages over the live Layer and httpClient end as they do over GitHubTest.layer, and the answer is handed the same params, payload, query and accept, each query value as its text and an empty list as no key",
    { draw: sameDraws },
    ({ draw }) =>
      Effect.gen(function* () {
        const login = tokenLogin(tokenText("ghp_", draw.said));

        for (const each of sameCases(draw)) {
          const viaFake = recorded(each.answer);
          const fakeExit = yield* Effect.exit(
            each.program.pipe(
              Effect.provide(GitHubTest.layer([viaFake.answer], { longestWait: "0 seconds" })),
            ),
          );

          const viaClient = recorded(each.answer);
          const client = GitHubTest.httpClient([viaClient.answer]);
          const clientExit = yield* Effect.exit(
            each.program.pipe(Effect.provide(liveOver(client, login))),
          );

          assert.deepStrictEqual(
            outcome(clientExit),
            outcome(fakeExit),
            `${each.name}: the same end`,
          );

          const read = (asked: typeof viaFake.asked) =>
            asked.map((one) => ({
              params: one.params,
              query: asText(one.query),
              ...(one.body === undefined ? {} : { body: one.body }),
              ...(one.accept === undefined ? {} : { accept: one.accept }),
            }));

          expect(read(viaClient.asked), `${each.name}: the same asked`).toStrictEqual(
            read(viaFake.asked),
          );
          expect(viaClient.asked.length, `${each.name}: the answer ran`).toBeGreaterThan(0);
        }
      }),
    { arbitrary: { seed: SEED, runs: 25 } },
  );
});

// N2. Plant: take the first match in list order (o1, o2); compare whole segments only, so `{base}...{head}` ties with
// `{basehead}` (o2).
describe("N2, the most concrete answer", () => {
  it.effect.prop(
    "N2: of two answers whose templates both match a path, the one with more literal text at the first segment they differ wins in either list order, and two answers for the same route text go by list order",
    { owner: word, repo: word, base: word, head: word, id: between(0, 2_000_000_000) },
    ({ owner, repo, base, head, id }) =>
      Effect.gen(function* () {
        const login = tokenLogin("ghp_n2token");

        const pairs = [
          {
            name: "o1: /user/repos",
            first: [UserRepos.route, "concrete"],
            second: [UserById.route, "templated"],
            calls: [
              { program: GitHub.call(UserRepos, {}), winner: "concrete" },
              {
                program: GitHub.call(UserById, { params: { account_id: id } }),
                winner: "templated",
              },
            ],
          },
          {
            name: "o2: compare a...b",
            first: [CompareSplit.route, "split"],
            second: [CompareJoined.route, "joined"],
            calls: [
              {
                program: GitHub.call(CompareJoined, {
                  params: { owner, repo, basehead: `${base}...${head}` },
                }),
                winner: "split",
              },
              {
                program: GitHub.call(CompareSplit, { params: { owner, repo, base, head } }),
                winner: "split",
              },
            ],
          },
        ] as const;

        for (const pair of pairs) {
          for (const reversed of [false, true]) {
            for (const call of pair.calls) {
              const heard: Array<string> = [];
              const listed = [
                marked(pair.first[0], pair.first[1], heard),
                marked(pair.second[0], pair.second[1], heard),
              ];
              const client = GitHubTest.httpClient(reversed ? listed.toReversed() : listed);

              yield* call.program.pipe(Effect.provide(liveOver(client, login)));

              expect(heard, `${pair.name}, ${reversed ? "reversed" : "in order"}`).toEqual([
                call.winner,
              ]);
            }
          }
        }

        // (o3) Two answers for the same route text: a tie, so the first listed wins.
        for (const order of [
          ["one", "two"],
          ["two", "one"],
        ] as const) {
          const heard: Array<string> = [];
          const client = GitHubTest.httpClient([
            marked(UserRepos.route, order[0], heard),
            marked(UserRepos.route, order[1], heard),
          ]);

          yield* GitHub.call(UserRepos, {}).pipe(Effect.provide(liveOver(client, login)));

          expect(heard, "o3: list order").toEqual([order[0]]);
        }
      }),
    { arbitrary: { seed: SEED, runs: 30 } },
  );
});

// N3. Plant: match on `url.pathname` (p2); check only the origin (p3); check only that the path starts with the api path's
// text, so `/api/v30/...` passes (p4).
describe("N3, the address", () => {
  it.effect.prop(
    "N3: requests match on the path after the address's own, with the default address and one with a port and a path; a request to another origin, or to the same origin outside the api path, dies naming its origin and path, and no answer runs",
    { owner: word, repo: word, host: word },
    ({ owner, repo, host }) =>
      Effect.gen(function* () {
        const login = tokenLogin("ghp_n3token");
        const { origin, apiUrl } = enterprise(host);
        const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

        // (p1) The default address.
        const plain = GitHubTest.httpClient([repoAnswer({ count: 0 })]);

        yield* GitHub.call(GetRepo, { params: { owner, repo } }).pipe(
          Effect.provide(liveOver(plain, login)),
        );

        expect(
          plain.sent().map((each) => each.path),
          "p1",
        ).toEqual([path]);

        // (p2) A port and a path: the request is matched on what follows `/api/v3`.
        const server = GitHubTest.httpClient([repoAnswer({ count: 0 })], { apiUrl });

        yield* GitHub.call(GetRepo, { params: { owner, repo } }).pipe(
          Effect.provide(liveOver(server, login, apiUrl)),
        );

        expect(
          server.sent().map((each) => [each.path, each.params]),
          "p2",
        ).toEqual([[path, { owner, repo }]]);

        // (p3) and (p4): an answer sends the request off the address; the stand-in dies before any answer runs again.
        for (const place of outside(origin)) {
          const runs = { count: 0 };
          const away = GitHubTest.httpClient(
            [
              {
                route: GetRepo.route,
                reply: () => {
                  runs.count += 1;

                  return { status: 302, headers: { location: place.url }, body: "" };
                },
              },
            ],
            { apiUrl },
          );

          const exit = yield* Effect.exit(
            GitHub.call(GetRepo, { params: { owner, repo } }).pipe(
              Effect.provide(liveOver(away, login, apiUrl)),
            ),
          );
          const url = new URL(place.url);

          expect(diedWith(exit), `${place.name}: it dies naming the origin and the path`).toContain(
            `${url.origin}${url.pathname}`,
          );
          expect(runs.count, `${place.name}: only the first answer ran`).toBe(1);
        }
      }),
    { arbitrary: { seed: SEED, runs: 30 } },
  );
});

// N4. Plant: reply 404 or 599 to a request no answer covers; put the request's headers in the message; drop the segment-count
// check in `match`.
describe("N4, a request no answer covers", () => {
  it.effect.prop(
    "N4: a request no answer covers, a template one segment shorter or longer than its path included, dies with its method and path, at a plain call and at an installation login's build; nothing is replied, nothing is logged, and the message holds no token",
    { draw: appDraws },
    ({ draw }) =>
      Effect.gen(function* () {
        const token = tokenText("ghp_", draw.token);
        const path = `/repos/${encodeURIComponent(draw.owner)}/${encodeURIComponent(draw.repo)}`;
        const bare = GitHubTest.httpClient([]);

        const call = yield* Effect.exit(
          GitHub.call(GetRepo, { params: { owner: draw.owner, repo: draw.repo } }).pipe(
            Effect.provide(liveOver(bare, tokenLogin(token))),
          ),
        );

        expect(diedWith(call), "a plain call dies, with nothing replied").toBeTypeOf("string");
        expect(diedWith(call), "a plain call dies naming the method and the path").toContain(
          `GET ${path}`,
        );
        expect(bare.sent(), "nothing read").toEqual([]);

        // A template one segment shorter and one segment longer than the path called covers nothing.
        const near = GitHubTest.httpClient([
          repoAnswer({ count: 0 }),
          GitHubTest.answer(PullFiles, () => []),
        ]);
        const nearExit = yield* Effect.exit(
          GitHub.call(ListPulls, { params: { owner: draw.owner, repo: draw.repo } }).pipe(
            Effect.provide(liveOver(near, tokenLogin(token))),
          ),
        );

        expect(
          diedWith(nearExit),
          "a shorter and a longer template: it dies, with nothing replied",
        ).toBeTypeOf("string");
        expect(diedWith(nearExit), "it dies naming the method and the path").toContain(
          `GET ${path}/pulls`,
        );
        expect(near.sent(), "nothing read").toEqual([]);

        const pair = keyAt(draw.key);
        const login = new Login.Installation({
          appId: draw.appId,
          key: Redacted.make(pair.privatePem),
          installationId: draw.installationId,
        });
        const empty = GitHubTest.httpClient([], {
          app: { appId: draw.appId, publicKey: pair.publicPem },
        });
        const build = yield* Effect.exit(Effect.provide(Effect.void, liveOver(empty, login)));

        expect(
          diedWith(build),
          "the installation's token ask dies, with nothing replied",
        ).toBeTypeOf("string");
        expect(
          diedWith(build),
          "the installation's token ask dies naming the method and the path",
        ).toContain(`POST /app/installations/${draw.installationId}/access_tokens`);

        for (const message of [diedWith(call) ?? "", diedWith(build) ?? ""]) {
          for (const window of windows(token)) {
            expect(message.includes(window), "no part of the token").toBe(false);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 15 } },
  );
});

// N5. Plant: hand every answer `None` (a1); log only the requests an answer ran for (j1); give the log itself, not a copy.
describe("N5, who a request went as, and the log", () => {
  it.effect.prop(
    "N5: auth is Token with exactly the bearer text sent and None when none was; sent() lists every request read, in order, a JWT-refused one included, and changing the array it gave changes nothing",
    { draw: appDraws },
    ({ draw }) =>
      Effect.gen(function* () {
        const own = tokenText("ghp_", draw.token);
        const once = tokenText("ghs_", draw.marker);
        const runs = { count: 0 };
        const client = GitHubTest.httpClient([
          repoAnswer(runs),
          GitHubTest.answer(Zen, () => "Keep it logically awesome."),
        ]);
        const params = { owner: draw.owner, repo: draw.repo };

        yield* Effect.gen(function* () {
          yield* GitHub.call(GetRepo, { params });
          yield* GitHub.call(Zen, {});
          yield* GitHub.call(GetRepo, { params }, { token: Redacted.make(once) });
          yield* GitHub.call(GetRepo, { params });
        }).pipe(Effect.provide(liveOver(client, tokenLogin(own))));

        const sent = client.sent();

        expect(
          sent.map((each) => [each.route, each.auth._tag, bearerOf(each)]),
          "a1, a4, a5",
        ).toEqual([
          [GetRepo.route, "Token", own],
          [Zen.route, "None", undefined],
          [GetRepo.route, "Token", once],
          [GetRepo.route, "Token", own],
        ]);

        // The array given is a copy: emptying it leaves the log as it was.
        Reflect.set(sent, "length", 0);

        expect(client.sent(), "a copy").toHaveLength(4);

        // With the App given, a JWT it refuses is read, and logged, though its answer never runs.
        const pair = keyAt(draw.key);
        const checked = GitHubTest.httpClient([...loginAnswers(draw.appId), repoAnswer(runs)], {
          app: { appId: draw.appId, publicKey: pair.publicPem },
        });

        yield* Effect.provide(
          Effect.void,
          liveOver(
            checked,
            new Login.App({ appId: draw.appId, key: Redacted.make(pair.privatePem) }),
          ),
        );

        const good = bearerOf(checked.sent()[0]) ?? "";
        const [bad] = jwtClasses(good, draw.appId, draw.key);
        const before = runs.count;

        yield* Effect.exit(
          GitHub.call(GetRepo, { params }, { token: Redacted.make(bad?.jwt ?? "") }).pipe(
            Effect.provide(liveOver(checked, tokenLogin(own))),
          ),
        );

        expect(
          checked.sent().map((each) => bearerOf(each)),
          "j1: the refused request is logged",
        ).toEqual([good, bad?.jwt]);
        expect(runs.count, "its answer did not run").toBe(before);
      }),
    { arbitrary: { seed: SEED, runs: 15 } },
  );
});

// N6. Plant: skip the signature check (j1, j5); check the signature but not `iss` (j2); trust the header's `alg` (j3, j4); compare
// `iss` as a number, so `"4242"` is refused (j7); read the header's `alg` as any text (j8, j9).
describe("N6, the JWT check", () => {
  it.effect.prop(
    "N6: with app given, an App login and an installation login build and every JWT sent verifies; each bad JWT gets GitHub's 401 and its answer does not run, a key of another App fails each login with LoginFailed { cause: ClientError 401 }, and a public key that does not decode dies at build naming the option",
    { draw: appDraws },
    ({ draw }) =>
      Effect.gen(function* () {
        const pair = keyAt(draw.key);
        const app = { appId: draw.appId, publicKey: pair.publicPem };
        const runs = { count: 0 };
        const client = GitHubTest.httpClient([...loginAnswers(draw.appId), repoAnswer(runs)], {
          app,
        });
        const params = { owner: draw.owner, repo: draw.repo };
        const key = Redacted.make(pair.privatePem);

        yield* GitHub.call(GetRepo, { params }).pipe(
          Effect.provide(liveOver(client, new Login.App({ appId: draw.appId, key }))),
        );
        yield* GitHub.call(GetRepo, { params }).pipe(
          Effect.provide(
            liveOver(
              client,
              new Login.Installation({
                appId: draw.appId,
                key,
                installationId: draw.installationId,
              }),
            ),
          ),
        );

        const jwts = client
          .sent()
          .map((each) => bearerOf(each))
          .filter(isJwt);

        expect(jwts.length, "GET /app, the App's call and the token ask").toBe(3);

        for (const jwt of jwts) {
          const read = readJwt(jwt, pair.publicPem);

          expect(read?.verified, "it verifies").toBe(true);
          expect(String(read?.claims.iss), "it names the App").toBe(String(draw.appId));
        }

        for (const each of jwtClasses(jwts[0] ?? "", draw.appId, draw.key)) {
          const before = runs.count;
          const exit = yield* Effect.exit(
            GitHub.call(GetRepo, { params }, { token: Redacted.make(each.jwt) }).pipe(
              Effect.provide(liveOver(client, tokenLogin("ghp_n6token"))),
            ),
          );

          if (each.passes) {
            expect(Exit.isSuccess(exit), each.name).toBe(true);
            expect(runs.count, `${each.name}: the answer ran`).toBe(before + 1);
          } else {
            expect(refusal(exit), each.name).toEqual({ status: 401, message: UNDECODED });
            expect(runs.count, `${each.name}: the answer did not run`).toBe(before);
          }
        }

        // (j1) at the login: a key of another App.
        const wrong = Redacted.make(otherKey(draw.key).privatePem);

        for (const login of [
          new Login.App({ appId: draw.appId, key: wrong }),
          new Login.Installation({
            appId: draw.appId,
            key: wrong,
            installationId: draw.installationId,
          }),
        ]) {
          const exit = yield* Effect.exit(Effect.provide(Effect.void, liveOver(client, login)));

          expect(loginFailure(exit), login._tag).toEqual({
            login: login._tag === "App" ? "app" : "installation",
            cause: "ClientError",
            status: 401,
          });
        }

        // (k) A public key that does not decode.
        const marker = tokenText("k", draw.marker);
        const broken = GitHubTest.httpClient([], {
          app: { appId: draw.appId, publicKey: `not a key ${marker}` },
        });
        const died = diedWith(
          yield* Effect.exit(Effect.provide(Effect.void, liveOver(broken, tokenLogin("ghp_k")))),
        );

        expect(died, "k: dies at build").toContain("app.publicKey");
        expect(died, "k: names no part of the text").not.toContain(marker);
      }),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});

// N7. Plant: refuse every bearer that is not a JWT when app is given (a2); check JWTs even without app.
describe("N7, what is not checked", () => {
  it.effect.prop(
    "N7: without app, every JWT reaches its answer; with app, an installation token and a per-call token with no dot reach theirs unchecked",
    { draw: appDraws },
    ({ draw }) =>
      Effect.gen(function* () {
        const pair = keyAt(draw.key);
        const key = Redacted.make(pair.privatePem);
        const params = { owner: draw.owner, repo: draw.repo };
        const runs = { count: 0 };
        const app = { appId: draw.appId, publicKey: pair.publicPem };
        const checked = GitHubTest.httpClient([...loginAnswers(draw.appId), repoAnswer(runs)], {
          app,
        });

        yield* Effect.provide(
          Effect.void,
          liveOver(checked, new Login.App({ appId: draw.appId, key })),
        );

        const good = bearerOf(checked.sent()[0]) ?? "";
        const open = GitHubTest.httpClient([repoAnswer(runs)]);

        for (const each of jwtClasses(good, draw.appId, draw.key)) {
          const before = runs.count;

          yield* GitHub.call(GetRepo, { params }, { token: Redacted.make(each.jwt) }).pipe(
            Effect.provide(liveOver(open, tokenLogin("ghp_n7token"))),
          );

          expect(runs.count, `${each.name}: no app, so its answer ran`).toBe(before + 1);
        }

        const installation = new Login.Installation({
          appId: draw.appId,
          key,
          installationId: draw.installationId,
        });
        const own = tokenText("ghp_", draw.token);

        yield* Effect.gen(function* () {
          yield* GitHub.call(GetRepo, { params });
          yield* GitHub.call(GetRepo, { params }, { token: Redacted.make(own) });
        }).pipe(Effect.provide(liveOver(checked, installation)));

        expect(
          checked
            .sent()
            .slice(-2)
            .map((each) => bearerOf(each)),
          "a2 and a4 went unchecked",
        ).toEqual([issuedToken(draw.appId, 1), own]);
      }),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});

// N8. Plant: name the bearer in the message of a request no answer covers; echo the JWT in the 401 body.
describe("N8, what never shows", () => {
  it.effect.prop(
    "N8: no die message, no reply the stand-in writes, no span and no log line of a run holds a 16-character window of the key, a JWT or a bearer token",
    { draw: appDraws },
    ({ draw }) =>
      Effect.gen(function* () {
        const pair = keyAt(draw.key);
        const key = Redacted.make(pair.privatePem);
        const params = { owner: draw.owner, repo: draw.repo };
        const own = tokenText("ghp_", draw.token);
        const app = { appId: draw.appId, publicKey: pair.publicPem };
        const client = GitHubTest.httpClient(
          [...loginAnswers(draw.appId), repoAnswer({ count: 0 })],
          { app },
        );
        const texts: Array<string> = [];

        const run = yield* shown(
          Effect.gen(function* () {
            yield* GitHub.call(GetRepo, { params }).pipe(
              Effect.provide(
                liveOver(
                  client,
                  new Login.Installation({
                    appId: draw.appId,
                    key,
                    installationId: draw.installationId,
                  }),
                ),
              ),
            );
            yield* GitHub.call(GetRepo, { params }).pipe(
              Effect.provide(liveOver(client, new Login.App({ appId: draw.appId, key }))),
            );

            const good = client
              .sent()
              .map((each) => bearerOf(each))
              .find(isJwt);
            const [bad] = jwtClasses(good ?? "", draw.appId, draw.key);

            // A refused JWT and an uncovered request, through the live client.
            const refused = yield* Effect.exit(
              GitHub.call(GetRepo, { params }, { token: Redacted.make(bad?.jwt ?? "") }).pipe(
                Effect.provide(liveOver(client, tokenLogin(own))),
              ),
            );
            const uncovered = yield* Effect.exit(
              GitHub.call(UserRepos, {}, { token: Redacted.make(bad?.jwt ?? "") }).pipe(
                Effect.provide(liveOver(client, tokenLogin(own))),
              ),
            );

            texts.push(Cause.pretty(Exit.isFailure(refused) ? refused.cause : Cause.empty));
            texts.push(
              diedWith(uncovered) ?? "",
              Exit.isFailure(uncovered) ? Cause.pretty(uncovered.cause) : "",
            );

            // The same two straight to the stand-in, so the reply it writes is read as it wrote it.
            const http = yield* Effect.provide(HttpClient.HttpClient, client.layer);
            const reply = yield* http.execute(
              HttpClientRequest.get(`https://api.github.com/repos/o/r`).pipe(
                HttpClientRequest.bearerToken(bad?.jwt ?? ""),
              ),
            );

            expect(reply.status, "the stand-in refused it").toBe(401);

            texts.push(yield* reply.text);

            const straight = yield* Effect.exit(
              http.execute(
                HttpClientRequest.get(`https://api.github.com/user/repos`).pipe(
                  HttpClientRequest.bearerToken(own),
                ),
              ),
            );

            texts.push(diedWith(straight) ?? "");
            expect(diedWith(straight), "it died").toBeDefined();
          }),
        );

        expect(Exit.isSuccess(run.exit), "the run itself ends well").toBe(true);

        const secrets = [
          ...keyForms(pair.privatePem),
          own,
          ...client
            .sent()
            .map((each) => bearerOf(each))
            .filter(Predicate.isNotUndefined),
        ];
        const shownTexts = [...texts, ...run.spans, ...run.logs];

        for (const secret of secrets) {
          for (const window of windows(secret)) {
            const holder = shownTexts.find((text) => text.includes(window));

            expect(holder, `a window of a secret is shown`).toBeUndefined();
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 6 } },
  );
});
