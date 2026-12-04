// The live Layer of ticket 1945's second slice, `GitHubLive.layer`, over the real `FetchHttpClient.layer` with a stand-in for
// `fetch` (GitHubLive.wire.test-support.ts): H1 to H10, and F3; H11, the App and installation logins of ticket 2661; and H12 to H15,
// the rate limits of ticket 2677, on `TestClock`; and W1 to W7, ticket 1949's wait for a rate limit, on `TestClock`; and H16 and
// H17, ticket 3217's `Login.Injected` and the how-to's two layers. Everything
// runs in memory: the stand-in makes a real `Request` and answers a real `Response`, so no socket opens and no law needs the
// network. The real GitHub is I1's, in GitHubLive.integration.test.ts. The settings are in Settings.test.ts and the types in
// GitHubLive.types.test.ts.
import { assert, beforeEach, describe, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Inspectable,
  Layer,
  Option,
  Predicate,
  Redacted,
  Schema,
  Stream,
  Tracer,
} from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { TestClock } from "effect/testing";
import {
  between,
  CreateIssue,
  failure,
  GetRepo,
  ListCheckRuns,
  reachable,
  reasonHeld,
  SEED,
  spanText,
  tokenForms,
  word,
  Zen,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { AddStar, ReadNode } from "./GitHubGraphQL.test-support.ts";
import {
  addresses,
  atTheEdge,
  badTokens,
  bodyClasses,
  chains,
  DEFAULT_LONGEST,
  type Ending,
  goodAddresses,
  goodTokens,
  host,
  limitDraws,
  limits,
  type Limited,
  limitThenAnswer,
  liveSettings,
  longestText,
  noTimes,
  notLimits,
  notWaited,
  pastTheLimit,
  pick,
  queryClasses,
  queryString,
  queryText,
  makeRequest,
  REPO_ANSWER,
  reply,
  resources,
  retryAfter,
  secondaryHits,
  secondaryMisses,
  send,
  showsAny,
  type Step,
  type WaitCase,
  waitDraws,
  waits,
  withResource,
} from "./GitHubLive.test-support.ts";
import * as GitHubLive from "./GitHubLive.ts";
import {
  resetBounded,
  type Seen,
  stepAnswer,
  stepped,
  stepWallAfterSample,
  through,
  waitedFake,
  waitedLive,
} from "./GitHubLive.wire.test-support.ts";
import {
  app,
  atStart,
  bothTo,
  drawn,
  FindInstallation,
  installation,
  issuedToken,
  keyAt,
  MINUTE,
  moveTo,
  narrowings,
  readJwt,
  START,
} from "./Login.test-support.ts";
import { ListBranches } from "./Pages.test-support.ts";
import type * as Settings from "./Settings.ts";
import * as GitHubTest from "./TestGitHub.ts";

beforeEach(resetBounded);

const API_VERSION = "2022-11-28";

const REPO_JSON = { id: 1296269, full_name: "o/r", private: false };

const ZEN_TEXT = "Approachable is better than simple.";

/** A path as `call` writes it: a filled `{owner}` and `{repo}`, each percent-encoded. */
const repoPath = (owner: string, repo: string): string =>
  `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

const originFrom = (url: string): string => new URL(url).origin;

const drawn1 = Arbitrary.all({
  address: addresses,
  one: queryText,
  two: word,
  count: between(1, 9000),
  owner: word,
  repo: word,
});

// H1, what a request carries. Plant: join with `new URL(path, apiUrl)` (l's prefix is lost); join by plain concatenation (k's trailing
// slash writes `//repos`); join a list with commas (o); write the query by hand with no encoding (n's `&` splits a value); send
// `2026-03-10`; leave the client's trace propagation on (a `traceparent` shows); write a list as its bare key repeated, as
// `UrlParams.fromInput` does (o's lists show `exclude=`); write `[]` only for two items or more (o's list of one); write `exclude[]=`
// for an empty list (o's empty list); write the key's `[]` by hand as `%5B%5D` before encoding (n's marks show `%255B`).
describe("H1, what a request carries", () => {
  it.effect.prop(
    "over the real fetch client, the URL is the address with one trailing slash dropped, the filled path, then the query as URLSearchParams writes it, a list as its key with [] after it once per item and an empty list as nothing; the headers are accept, the API date, a fixed user agent, the token, and a JSON content type exactly when a body goes, whose text is the Request's body as JSON; no trace header",
    { drawn: drawn1 },
    ({ drawn }) =>
      Effect.gen(function* () {
        const token = goodTokens(drawn.owner, drawn.count)[0]?.token ?? "";

        for (const address of goodAddresses(drawn.address.host, drawn.address.port)) {
          const base = address.value.endsWith("/") ? address.value.slice(0, -1) : address.value;
          const path = repoPath(drawn.owner, drawn.repo);

          for (const [index, each] of queryClasses(drawn.one, drawn.two, drawn.count).entries()) {
            const accept = index % 2 === 0 ? undefined : "application/vnd.github.raw+json";

            const request = makeRequest({
              method: "GET",
              path,
              query: each.query,
              auth: GitHub.Auth.Login(),
              ...(accept === undefined ? {} : { accept }),
            });

            // Under a caller's span, so a client that propagates a trace has one to propagate.
            const run = yield* through(
              send(request).pipe(Effect.withSpan("caller")),
              { login: token, apiUrl: address.value },
              () => reply("{}"),
            );

            const label = `${address.name}, ${each.name}`;
            const qs = queryString(each.query);
            const seen = run.seen[0];

            expect(Exit.isSuccess(run.exit), label).toBe(true);
            expect(run.seen, label).toHaveLength(1);
            expect(seen?.method, label).toBe("GET");
            expect(seen?.url, label).toBe(new URL(`${base}${path}${qs === "" ? "" : `?${qs}`}`).href);
            expect(seen?.body, `${label}: no body`).toBeUndefined();

            assert.deepStrictEqual(
              seen?.headers,
              {
                accept: accept ?? "application/vnd.github+json",
                "x-github-api-version": API_VERSION,
                "user-agent": "kalfa-github",
                authorization: `Bearer ${token}`,
              },
              label,
            );
          }

          for (const each of bodyClasses(drawn.one, drawn.count)) {
            const run = yield* through(
              send(
                makeRequest({
                  method: "POST",
                  path: `${repoPath(drawn.owner, drawn.repo)}/issues`,
                  body: each.body,
                  auth: GitHub.Auth.Login(),
                  route: "POST /repos/{owner}/{repo}/issues",
                }),
              ).pipe(Effect.withSpan("caller")),
              { login: token, apiUrl: address.value },
              () => reply("{}", 201),
            );

            const label = `${address.name}, ${each.name}`;
            const seen = run.seen[0];

            expect(Exit.isSuccess(run.exit), label).toBe(true);
            expect(seen?.method, label).toBe("POST");
            expect(seen?.body, label).toBe(JSON.stringify(each.body));

            assert.deepStrictEqual(
              seen?.headers,
              {
                accept: "application/vnd.github+json",
                "x-github-api-version": API_VERSION,
                "user-agent": "kalfa-github",
                authorization: `Bearer ${token}`,
                "content-type": "application/json; charset=utf-8",
              },
              label,
            );
          }
        }

        expect(GitHub.apiVersion).toBe(API_VERSION);
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );

  // Plant: go back to `UrlParams.fromInput` (`cwes=79&cwes=284&cwes=22`); write a list as `cwes[0]=79` in the product and in
  // `queryString` together (the property stays green, this goes red).
  it.effect(
    "vector: GitHub's own example of a list, cwes[]=79&cwes[]=284&cwes[]=22, is the query a list of three goes out as",
    () =>
      // vector: the example of `cwes` on `GET /advisories` in GitHub's description, `@octokit/openapi-types` 29.0.1, `types.d.ts:92277`.
      Effect.gen(function* () {
        const run = yield* through(
          send(
            makeRequest({
              method: "GET",
              path: "/advisories",
              query: { cwes: ["79", "284", "22"] },
              auth: GitHub.Auth.None(),
            }),
          ),
          { login: "unused", apiUrl: "https://api.github.com" },
          () => reply("[]"),
        );

        expect(Exit.isSuccess(run.exit)).toBe(true);

        const url = new URL(run.seen[0]?.url ?? "https://api.github.com/");

        expect(url.pathname).toBe("/advisories");
        expect(decodeURIComponent(url.search)).toBe("?cwes[]=79&cwes[]=284&cwes[]=22");
      }),
  );
});

const drawn2 = Arbitrary.all({ marker: word, other: word, length: between(0, 100000) });

// H2, the token goes to one header. Plant: delete the `token68` check (q reaches the real `Headers`, which fails with the token in its
// message); send `token <value>` in place of `Bearer`; send the login's token on a `None` request.
describe("H2, the token goes to one header", () => {
  it.effect.prop(
    "authorization is Bearer and the token for a Login and a Token request and absent for None; a token a header cannot carry fails as Undecodable input whose message names no part of it, and fetch was never called",
    { drawn: drawn2 },
    ({ drawn }) =>
      Effect.gen(function* () {
        const bad = badTokens(drawn.marker);
        const good = goodTokens(drawn.marker, drawn.length);
        const login = goodTokens(drawn.other, drawn.length)[0]?.token ?? "";
        const path = repoPath("o", "r");

        for (const each of good) {
          const asLogin = yield* through(
            send(makeRequest({ method: "GET", path, auth: GitHub.Auth.Login() })),
            { login: each.token },
            () => reply("{}"),
          );

          expect(Exit.isSuccess(asLogin.exit), `${each.name}: as the login`).toBe(true);
          expect(asLogin.seen[0]?.headers.authorization, `${each.name}: as the login`).toBe(`Bearer ${each.token}`);

          const asToken = yield* through(
            send(makeRequest({ method: "GET", path, auth: GitHub.Auth.Token({ token: Redacted.make(each.token) }) })),
            { login },
            () => reply("{}"),
          );

          expect(asToken.seen[0]?.headers.authorization, `${each.name}: as the call's own`).toBe(
            `Bearer ${each.token}`,
          );

          const none = yield* through(
            send(makeRequest({ method: "GET", path, auth: GitHub.Auth.None() })),
            { login: each.token },
            () => reply("{}"),
          );

          expect(none.seen, `${each.name}: nobody`).toHaveLength(1);
          expect(Object.hasOwn(none.seen[0]?.headers ?? {}, "authorization"), `${each.name}: nobody`).toBe(false);
        }

        for (const each of bad) {
          const forms = tokenForms(each.token);

          for (const way of ["the login", "the call's own"] as const) {
            const run = yield* through(
              send(
                makeRequest({
                  method: "GET",
                  path,
                  auth:
                    way === "the login" ? GitHub.Auth.Login() : GitHub.Auth.Token({ token: Redacted.make(each.token) }),
                }),
              ),
              { login: way === "the login" ? each.token : login },
              () => reply("{}"),
            );

            const found = reasonHeld(run.exit);
            const label = `${each.name}, as ${way}`;

            expect(found?.reason._tag, label).toBe("Undecodable");

            if (found?.reason._tag === "Undecodable") {
              expect(found.reason.side, label).toBe("input");
              expect(showsAny([found.reason.message, found.operation], forms), `${label}: the message`).toEqual([]);
            }

            expect(run.seen, `${label}: fetch was never called`).toHaveLength(0);
          }

          // A request that sends nobody never reads the login's token, so a login nobody checked is no matter to it.
          const none = yield* through(
            send(makeRequest({ method: "GET", path, auth: GitHub.Auth.None() })),
            { login: each.token },
            () => reply("{}"),
          );

          expect(Exit.isSuccess(none.exit), `${each.name}: nobody`).toBe(true);
          expect(none.seen, `${each.name}: nobody`).toHaveLength(1);
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

const drawn3 = Arbitrary.all({
  marker: word,
  count: between(2, 20),
  keys: Arbitrary.array(between(0, 100000), { minLength: 20, maxLength: 20 }),
  has: Arbitrary.array(pick([true, false]), { minLength: 20, maxLength: 20 }),
});

// H3, one call's token stays with it. Plant: keep the last `options.token` in a variable the Layer shares (a call that overlaps
// another sends the other's token).
describe("H3, one call's token stays with it", () => {
  it.effect.prop(
    "each request the stand-in saw carries exactly its own call's token, or the login's when it had none, whatever order the replies come in, and each call gets its own answer",
    { drawn: drawn3 },
    ({ drawn }) =>
      Effect.gen(function* () {
        const ids = Array.from({ length: drawn.count }, (_, id) => id);
        const login = goodTokens(`l${drawn.marker}`, 1)[0]?.token ?? "";

        const own = (id: number): string | undefined =>
          drawn.has[id] === true ? goodTokens(`${id}x${drawn.marker}`, id)[(id + 1) % 6]?.token : undefined;

        // The replies are held back until every call has sent, then let go one at a time in the drawn order.
        const gates = ids.map(() => {
          let resolve: () => void = () => undefined;

          const promise = new Promise<void>((done) => {
            resolve = done;
          });

          return { promise, resolve };
        });

        let arrived = 0;

        const release = async () => {
          const order = ids.toSorted((a, b) => (drawn.keys[a] ?? 0) - (drawn.keys[b] ?? 0) || a - b);

          for (const id of order) {
            gates[id]?.resolve();
            await new Promise<void>((done) => setTimeout(done, 0));
          }
        };

        const run = yield* through(
          Effect.forEach(
            ids,
            (id) =>
              GitHub.call(
                GetRepo,
                { params: { owner: `o${id}`, repo: "r" } },
                own(id) === undefined ? undefined : { token: Redacted.make(own(id) ?? "") },
              ),
            { concurrency: "unbounded" },
          ),
          { login },
          async (seen) => {
            const id = Number(/\/repos\/o(\d+)\/r$/u.exec(new URL(seen.url).pathname)?.[1]);

            arrived += 1;

            if (arrived === ids.length) {
              void release();
            }

            await gates[id]?.promise;

            return reply(JSON.stringify({ id, full_name: `o${id}/r`, private: false }));
          },
        );

        expect(run.seen).toHaveLength(ids.length);

        for (const seen of run.seen) {
          const id = Number(/\/repos\/o(\d+)\/r$/u.exec(new URL(seen.url).pathname)?.[1]);

          expect(seen.headers.authorization, `call ${id}`).toBe(`Bearer ${own(id) ?? login}`);
        }

        if (Exit.isSuccess(run.exit)) {
          assert.deepStrictEqual(
            run.exit.value.map((repo) => repo.id),
            ids,
          );
        } else {
          assert.fail("the calls failed");
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

/** H4's run count: each run crosses every class, so a run count only varies the words the classes are made of. */
const H4_RUNS = 12;

const drawn4 = Arbitrary.all({
  marker: word,
  other: host,
  host,
  length: between(0, 100000),
  secret: word,
});

/** A body that fails after its status came. */
const failingBody = (error: Error): Response =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"id":'));
        controller.error(error);
      },
    }),
    { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
  );

/** Every text a run can show: what the stand-in saw as URLs and as other hosts' headers, spans, logs, and the failure rendered. */
const shownBy = <A, E>(
  run: {
    readonly exit: Exit.Exit<A, E>;
    readonly seen: ReadonlyArray<{ readonly url: string; readonly headers: Readonly<Record<string, string>> }>;
    readonly spans: ReadonlyArray<Tracer.Span>;
    readonly logs: ReadonlyArray<string>;
  },
  origin: string,
): ReadonlyArray<string> => {
  const shown: Array<string> = [
    ...run.seen.map(({ url }) => url),
    ...run.seen
      .filter(({ url }) => originFrom(url) !== origin)
      .flatMap(({ headers }) => Object.entries(headers).flatMap(([name, value]) => [name, value])),
    ...run.spans.map(spanText),
    ...run.logs,
  ];

  if (Exit.isFailure(run.exit)) {
    for (const error of Cause.prettyErrors(run.exit.cause, { includeCauseInStack: true })) {
      shown.push(error.name, error.message, error.stack ?? "");
    }

    shown.push(Cause.pretty(run.exit.cause), ...Cause.prettyErrors(run.exit.cause).map(String));

    const held = Option.getOrUndefined(Cause.findErrorOption(run.exit.cause));

    if (Predicate.isObject(held)) {
      shown.push(String(held), Inspectable.toStringUnknown(held), JSON.stringify(held), ...reachable(held));
    }
  }

  return shown;
};

// H4 [secrets], the token never shows. Plant: send the token as `?access_token=`; annotate the span with the `authorization` header; keep
// the whole `HttpClientError` as `Unavailable`'s cause (the walk reaches `request.headers`); delete the `token68` check (q's fetch
// error shows it); log the request at debug level; put the token into the refusal's message.
describe("H4, the token never shows", () => {
  it.effect.prop(
    "for each outcome, as the login and as the call's own token, no URL the stand-in saw, no header of another host, no span, no log line, no rendering of the failure and no text it holds shows the token, its percent-encoding, its JSON form or its base64",
    { drawn: drawn4 },
    ({ drawn }) =>
      Effect.gen(function* () {
        const address = `https://${drawn.host}`;
        const params = { owner: "o", repo: "r" } as const;
        const raised = new TypeError(`fetch failed ${drawn.marker}`);
        const broken = new TypeError(`terminated ${drawn.marker}`);

        const outcomes: ReadonlyArray<{
          readonly name: string;
          readonly script: (url: string, index: number) => Response | Promise<Response>;
        }> = [
          { name: "a 2xx", script: () => reply(JSON.stringify(REPO_JSON)) },
          { name: "a 4xx", script: () => reply(JSON.stringify({ message: "Not Found", errors: "gone" }), 404) },
          { name: "a 5xx", script: () => reply("{}", 502) },
          { name: "fetch rejects", script: () => Promise.reject(raised) },
          { name: "the body fails", script: () => failingBody(broken) },
          { name: "an answer that cannot be read", script: () => reply("not json") },
          {
            name: "a redirect to another host",
            script: (_, index) =>
              index === 0
                ? reply(null, 302, { location: `https://${drawn.other}/logs/${drawn.marker}` })
                : reply(JSON.stringify(REPO_JSON)),
          },
          {
            name: "a redirect and a failure there",
            script: (_, index) =>
              index === 0 ? reply(null, 307, { location: `https://${drawn.other}/logs` }) : Promise.reject(raised),
          },
        ];

        for (const each of [...goodTokens(drawn.secret, drawn.length), ...badTokens(drawn.secret)]) {
          const forms = tokenForms(each.token);

          for (const way of ["the login", "the call's own"] as const) {
            for (const outcome of outcomes) {
              const run = yield* through(
                GitHub.call(
                  GetRepo,
                  { params },
                  way === "the login" ? undefined : { token: Redacted.make(each.token) },
                ),
                { login: way === "the login" ? each.token : "ghp_loginnotthistoken", apiUrl: address },
                (seen, index) => outcome.script(seen.url, index),
              );

              const label = `${each.name}, as ${way}, ${outcome.name}`;

              expect(showsAny(shownBy(run, address), forms), label).toEqual([]);
            }
          }
        }
      }),
    // One draw crosses every token, way and outcome (240 calls over the live Layer), so the classes are all reached in each run: the
    // draws only vary the words. At 60 runs the law cost 14,400 calls, over 7 s on an idle laptop, and a loaded box passed its
    // limit (three times the slowest test, floor 10 s); 12 runs cost a fifth of that and each plant above is red at every seed.
    { arbitrary: { seed: SEED, runs: H4_RUNS } },
  );
});

const drawn5 = Arbitrary.all({ marker: word, host });

const METHODS = ["GET", "PUT", "POST", "PATCH", "DELETE"] as const;

// H5, an exchange that failed. Plant: `Effect.orDie` the exchange (fetch's rejection is a defect); set `mayHaveApplied` true always (the GET
// fails); keep the `HttpClientError` as the cause; read only the status and skip the body's failure (the body that fails is a success).
describe("H5, an exchange that failed", () => {
  it.effect.prop(
    "when fetch rejects, or the body fails after the status came, the call fails with Unavailable, never a defect; mayHaveApplied is true for a write and false for a GET; the cause is the error fetch raised, never an HttpClientError",
    { drawn: drawn5 },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const method of METHODS) {
          const raised = new TypeError(`fetch failed ${drawn.marker}`);
          const broken = new TypeError(`terminated ${drawn.marker}`);

          const ways: ReadonlyArray<{
            readonly name: string;
            readonly raised: Error;
            readonly script: () => Response | Promise<Response>;
          }> = [
            { name: "fetch rejects", raised, script: () => Promise.reject(raised) },
            { name: "the body fails", raised: broken, script: () => failingBody(broken) },
          ];

          for (const way of ways) {
            const run = yield* through(
              send(makeRequest({ method, path: repoPath("o", "r"), auth: GitHub.Auth.Login() })),
              { login: "ghp_login", apiUrl: `https://${drawn.host}` },
              way.script,
            );

            const label = `${method}, ${way.name}`;
            const found = reasonHeld(run.exit);

            expect(Exit.isFailure(run.exit) && !Cause.hasDies(run.exit.cause), `${label}: never a defect`).toBe(true);
            expect(found?.reason._tag, label).toBe("Unavailable");

            if (found?.reason._tag === "Unavailable") {
              expect(found.reason.mayHaveApplied, label).toBe(method !== "GET");
              expect(Predicate.isTagged(found.reason.cause, "HttpClientError"), `${label}: no HttpClientError`).toBe(
                false,
              );
              const cause = found.reason.cause;

              expect(Predicate.isError(cause) ? cause.message : String(cause), `${label}: what fetch raised`).toContain(
                drawn.marker,
              );
            }
          }

          // An address no URL parser takes, forced in by a cast: the request cannot be built, so it never left, and a write
          // that never left may not have applied. No request reaches fetch.
          const unbuilt = yield* through(
            send(makeRequest({ method, path: repoPath("o", "r"), auth: GitHub.Auth.Login() })),
            { login: "ghp_login", unchecked: `https://[::1${drawn.marker}` },
            () => reply("{}"),
          );

          const refused = reasonHeld(unbuilt.exit);

          expect(
            Exit.isFailure(unbuilt.exit) && !Cause.hasDies(unbuilt.exit.cause),
            `${method}: no address, no defect`,
          ).toBe(true);
          expect(refused?.reason._tag, `${method}: no address`).toBe("Unavailable");
          expect(unbuilt.seen, `${method}: no address, nothing reached fetch`).toHaveLength(0);

          if (refused?.reason._tag === "Unavailable") {
            expect(refused.reason.mayHaveApplied, `${method}: a request never built never left`).toBe(false);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

const drawn6 = Arbitrary.all({ marker: word, host, length: between(1, 300) });

// H6, the reply as GitHub sent it. Plant: keep the header names as sent (u); read the body as Latin-1 bytes (v).
describe("H6, the reply as GitHub sent it", () => {
  it.effect.prop(
    "the Reply's status is the stand-in's, its header names are lowercase with the values fetch's Headers gives, and its body is what Response.text reads, replacement marks included",
    { drawn: drawn6 },
    ({ drawn }) =>
      Effect.gen(function* () {
        const bytes: ReadonlyArray<{ readonly name: string; readonly body: Uint8Array<ArrayBuffer> }> = [
          { name: "v: ASCII", body: new TextEncoder().encode(drawn.marker) },
          {
            name: "v: not UTF-8",
            body: Uint8Array.from([0xff, 0xfe, 0x80, ...new TextEncoder().encode(drawn.marker), 0xc3]),
          },
          {
            name: "v: a byte order mark",
            body: Uint8Array.from([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(drawn.marker)]),
          },
          { name: "v: past ASCII", body: new TextEncoder().encode(`é设😀${drawn.marker}`) },
          { name: "v: long", body: new TextEncoder().encode(drawn.marker.repeat(drawn.length)) },
        ];

        // A header value is Latin-1 at most, so the drawn word goes in as its percent-encoding.
        const mark = encodeURIComponent(drawn.marker);

        const headers: ReadonlyArray<{ readonly name: string; readonly init: Array<[string, string]> }> = [
          {
            name: "u: mixed case",
            init: [
              ["Content-Type", "application/json; charset=utf-8"],
              ["X-GitHub-Request-Id", mark],
              ["ETag", `"${mark}"`],
            ],
          },
          {
            name: "u: sent twice",
            init: [
              ["X-Dup", "a"],
              ["x-dup", mark],
              ["Link", '<https://x.test/1>; rel="next"'],
            ],
          },
          { name: "u: none", init: [] },
        ];

        for (const status of [200, 404, 422, 500]) {
          for (const each of bytes) {
            for (const header of headers) {
              const make = () => new Response(each.body, { status, headers: header.init });
              const expected = make();
              // Response.text() is UTF-8 decode: the byte order mark goes, and a byte that is no UTF-8 reads as U+FFFD.
              const expectedBody = new TextDecoder().decode(each.body);

              const run = yield* through(
                send(makeRequest({ method: "GET", path: repoPath("o", "r"), auth: GitHub.Auth.None() })),
                { login: "ghp_login", apiUrl: `https://${drawn.host}` },
                () => make(),
              );

              const label = `${status}, ${each.name}, ${header.name}`;

              const got = Exit.isSuccess(run.exit) ? run.exit.value : undefined;

              expect(got?.status, label).toBe(status);
              assert.deepStrictEqual(got?.headers, Object.fromEntries(expected.headers), label);
              expect(got?.body, label).toBe(expectedBody);
            }
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 40 } },
  );
});

const drawn7 = Arbitrary.all({ marker: word, host, one: queryText, count: between(1, 100) });

// H7, one span. Plant: drop `TracerDisabledWhen` (a second span, named `GET`, holds `url.full`).
describe("H7, one span", () => {
  it.effect.prop(
    "under a recording tracer, a live call ends exactly one span, github.call, with the three attributes of 1944; no span is named by a method and no attribute is url.full, url.path or url.query",
    { drawn: drawn7 },
    ({ drawn }) =>
      Effect.gen(function* () {
        const params = { owner: drawn.marker, repo: "r", ref: "main" } as const;

        const answers = {
          repo: () => reply(JSON.stringify(REPO_JSON)),
          runs: () => reply(JSON.stringify({ check_runs: [] })),
          missing: () => reply(JSON.stringify({ message: "Not Found" }), 404),
          zen: () => reply(ZEN_TEXT, 200, { "content-type": "text/plain;charset=utf-8" }),
        };

        const calls: ReadonlyArray<{
          readonly name: string;
          readonly program: Effect.Effect<unknown, unknown, GitHub.GitHub>;
          readonly answer: () => Response;
        }> = [
          {
            name: "a read",
            program: GitHub.call(GetRepo, { params: { owner: drawn.marker, repo: "r" } }),
            answer: answers.repo,
          },
          {
            name: "a read with a query",
            program: GitHub.call(ListCheckRuns, { params, query: { per_page: drawn.count, check_name: drawn.one } }),
            answer: answers.runs,
          },
          {
            name: "a 404",
            program: GitHub.call(GetRepo, { params: { owner: drawn.marker, repo: "r" } }),
            answer: answers.missing,
          },
          { name: "a text route", program: GitHub.call(Zen, {}), answer: answers.zen },
        ];

        for (const each of calls) {
          const run = yield* through(each.program, { login: "ghp_login", apiUrl: `https://${drawn.host}` }, () =>
            each.answer(),
          );

          expect(
            run.spans.map(({ name }) => name),
            each.name,
          ).toEqual(["github.call"]);

          const only = run.spans[0];
          const keys = [...(only?.attributes.keys() ?? [])];

          expect(keys.toSorted(), each.name).toEqual(
            ["http.request.method", "http.response.status_code", "kalfa.github.operation"].toSorted(),
          );

          for (const key of ["url.full", "url.path", "url.query"]) {
            expect(keys, `${each.name}: ${key}`).not.toContain(key);
          }

          for (const method of METHODS) {
            expect(
              run.spans.map(({ name }) => name),
              each.name,
            ).not.toContain(method);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 60 } },
  );
});

const drawn8 = Arbitrary.all({ marker: word, host, length: between(0, 100000) });

// H8, nothing at build. Plant: send `GET /user` when the Layer is built (p shows a request at build); check the token at build (q fails the
// Layer).
describe("H8, nothing at build", () => {
  it.effect.prop(
    "building the Layer never fails, whatever the login's token, and the stand-in fetch sees no request until the first call",
    { drawn: drawn8 },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const each of [...goodTokens(drawn.marker, drawn.length), ...badTokens(drawn.marker)]) {
          const built = yield* through(Effect.void, { login: each.token, apiUrl: `https://${drawn.host}` }, () =>
            reply("{}"),
          );

          expect(Exit.isSuccess(built.exit), `${each.name}: the Layer builds`).toBe(true);
          expect(built.seen, `${each.name}: no request at build`).toHaveLength(0);
        }

        const first = yield* through(
          GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } }),
          { login: goodTokens(drawn.marker, 1)[0]?.token ?? "", apiUrl: `https://${drawn.host}` },
          () => reply(JSON.stringify(REPO_JSON)),
        );

        expect(first.seen, "the first call sends").toHaveLength(1);
      }),
    { arbitrary: { seed: SEED, runs: 60 } },
  );
});

/** How a hop names its target. */
const KINDS = [
  "other host",
  "own origin, relative",
  "own origin, full",
  "same host, other scheme",
  "same host, other port",
] as const;

const STATUSES = [301, 302, 303, 307, 308] as const;

const hop = Arbitrary.all({ status: pick(STATUSES), kind: pick(KINDS), segment: word });

const drawn9 = Arbitrary.all({
  address: addresses,
  chain: Arbitrary.array(hop, { minLength: 2, maxLength: 9 }),
  limit: between(0, 7),
  secret: word,
  post: pick([true, false]),
  length: between(0, 100000),
});

interface Hop {
  readonly status: (typeof STATUSES)[number];
  readonly kind: (typeof KINDS)[number];
  readonly segment: string;
}

/** What a chain of hops sends, by an independent reading of the Fetch standard's rules: where each request goes, with what. */
const trail = (
  start: string,
  method: string,
  hasBody: boolean,
  chain: ReadonlyArray<Hop>,
  names: { readonly other: string; readonly port: number },
) => {
  const urls = [start];
  const methods = [method];
  const bodies = [hasBody];
  const keeps = [true];
  const locations: Array<string> = [];

  for (const [index, each] of chain.entries()) {
    const current = new URL(urls[index] ?? start);
    const segment = encodeURIComponent(each.segment);

    const locationOfKind: Record<(typeof KINDS)[number], string> = {
      "other host": `https://${names.other}/log/${index}/${segment}`,
      "own origin, relative": `/rel/${index}/${segment}`,
      "own origin, full": `${new URL(start).origin}/full/${index}/${segment}`,
      "same host, other scheme": `http://${new URL(start).host}/scheme/${index}/${segment}`,
      "same host, other port": `https://${new URL(start).hostname}:${names.port}/port/${index}/${segment}`,
    };

    const location = locationOfKind[each.kind];

    locations.push(location);

    const next = new URL(location, current);

    const asGet =
      (each.status === 303 && !["GET", "HEAD"].includes(methods[index] ?? "")) ||
      ((each.status === 301 || each.status === 302) && methods[index] === "POST");

    urls.push(next.href);
    methods.push(asGet ? "GET" : (methods[index] ?? method));
    bodies.push(asGet ? false : (bodies[index] ?? false));
    keeps.push((keeps[index] ?? false) && next.origin === current.origin);
  }

  return { urls, methods, bodies, keeps, locations };
};

// H9, a redirect keeps the token on GitHub's origin. Plant: leave `FetchHttpClient.RequestInit` out (the stand-in is handed `redirect:
// "follow"`); follow by hand and keep every header (x sends the token to the other host); drop `authorization` on every hop (y's
// same-origin hop loses it); compare the host, not the origin (z's other port keeps it); ignore `github.redirects` (a long chain is
// followed to its end); re-add `authorization` when a later hop returns to the address's origin (a chain that left and came back).
describe("H9, a redirect keeps the token on GitHub's origin", () => {
  it.effect.prop(
    "every request carries redirect: manual; a request to another origin, host, scheme or port, carries no authorization, proxy-authorization or cookie, and one that has stayed on the address's origin keeps its token; a 303, and a 301 or 302 after a POST, goes on as a GET with no body, and a 307 or 308 keeps both; once a chain has left GitHub's origin no later request carries a token, even one back on that origin; a chain longer than github.redirects stops and fails as Undecodable answer naming the status; the token is in no URL and no header another host got",
    { drawn: drawn9 },
    ({ drawn }) =>
      Effect.gen(function* () {
        const token = goodTokens(drawn.secret, drawn.length)[0]?.token ?? "";
        const forms = tokenForms(token);
        const address = `https://${drawn.address.host}:${drawn.address.port}`;
        const start = `${address}${repoPath("o", "r")}`;
        const names = { other: drawn.address.other, port: drawn.address.otherPort };
        const payload = { title: drawn.secret };

        // Each hop on its own, for each status and kind, so every class is reached; then the drawn chain, longer than the limit or not.
        const chains: ReadonlyArray<{
          readonly name: string;
          readonly chain: ReadonlyArray<Hop>;
          readonly limit: number;
        }> = [
          ...STATUSES.flatMap((status) =>
            KINDS.map((kind) => ({
              name: `${status} to ${kind}`,
              chain: [{ status, kind, segment: drawn.secret }],
              limit: 20,
            })),
          ),
          // A chain that leaves GitHub's origin and comes back: the token does not come back with it.
          ...STATUSES.flatMap((status) =>
            (["other host", "same host, other scheme", "same host, other port"] as const).map((kind) => ({
              name: `${status} to ${kind}, then back to the own origin, then on`,
              chain: [
                { status, kind, segment: drawn.secret },
                { status, kind: "own origin, full" as const, segment: drawn.secret },
                { status: 302 as const, kind: "own origin, relative" as const, segment: drawn.secret },
              ],
              limit: 20,
            })),
          ),
          { name: "the drawn chain", chain: drawn.chain, limit: drawn.limit },
          { name: "a chain longer than the limit", chain: [...drawn.chain, ...drawn.chain], limit: drawn.chain.length },
          { name: "no hop allowed", chain: drawn.chain, limit: 0 },
        ];

        for (const method of drawn.post ? (["GET", "POST"] as const) : (["GET"] as const)) {
          for (const each of chains) {
            const route = method === "GET" ? "GET" : "POST";
            const startFor = method === "GET" ? start : `${start}/issues`;
            const model = trail(startFor, route, method === "POST", each.chain, names);
            const sent = Math.min(each.chain.length, each.limit) + 1;
            const label = `${method}, ${each.name}`;

            const program =
              method === "GET"
                ? GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } })
                : GitHub.call(CreateIssue, { params: { owner: "o", repo: "r" }, payload });

            const run = yield* through(
              program,
              { login: token, apiUrl: address, redirects: each.limit },
              (_, index) => {
                const status = each.chain[index]?.status;
                const location = model.locations[index];

                return status !== undefined && location !== undefined
                  ? reply(null, status, { location })
                  : method === "GET"
                    ? reply(JSON.stringify(REPO_JSON))
                    : reply("{}", 201);
              },
            );

            expect(run.seen, `${label}: requests`).toHaveLength(sent);

            for (const [index, seen] of run.seen.entries()) {
              const at = `${label}, request ${index}`;

              expect(seen.redirect, `${at}: fetch does not follow by itself`).toBe("manual");
              expect(seen.url, `${at}: where`).toBe(model.urls[index]);
              expect(seen.method, `${at}: method`).toBe(model.methods[index]);
              expect(seen.body !== undefined, `${at}: body`).toBe(model.bodies[index]);

              if (model.bodies[index] === true) {
                expect(seen.body, `${at}: the body kept`).toBe(JSON.stringify(payload));
              }

              for (const name of ["proxy-authorization", "cookie"]) {
                expect(Object.hasOwn(seen.headers, name), `${at}: ${name}`).toBe(false);
              }

              if (originFrom(seen.url) !== address) {
                expect(Object.hasOwn(seen.headers, "authorization"), `${at}: another origin has no token`).toBe(false);
                expect(showsAny(Object.values(seen.headers), forms), `${at}: headers there`).toEqual([]);
              }

              if (model.keeps[index] === true) {
                expect(seen.headers.authorization, `${at}: the token stays on this origin`).toBe(`Bearer ${token}`);
              } else {
                // Once a chain has left GitHub's origin the token never comes back, even when a later hop returns to it.
                expect(Object.hasOwn(seen.headers, "authorization"), `${at}: gone for good after leaving`).toBe(false);
              }

              expect(showsAny([seen.url], forms), `${at}: the URL`).toEqual([]);
            }

            if (each.chain.length <= each.limit) {
              expect(Exit.isSuccess(run.exit), `${label}: the chain ends`).toBe(true);
            } else {
              const found = reasonHeld(run.exit);
              const last = each.chain[each.limit]?.status;

              expect(found?.reason._tag, label).toBe("Undecodable");

              if (found?.reason._tag === "Undecodable") {
                expect(found.reason.side, label).toBe("answer");
                expect(found.reason.message, `${label}: names the status`).toContain(String(last));
              }
            }
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 60 } },
  );
});

const drawn10 = Arbitrary.all({
  owner: word,
  repo: word,
  documentation: word,
  message: word,
  host,
  marker: word,
  limit: limitDraws,
});

/** A fake answer that replies with this status, these headers and this body, as GitHub sent them. */
const rawAnswer = (route: GitHub.RouteName, sent: Limited): GitHubTest.Answer => ({
  route,
  reply: () => ({ status: sent.status, headers: sent.headers, body: sent.body }),
});

// F3, the fake and the live client agree. Plant: let the fake write `/zen` with `JSON.stringify` (its text differs); let the live client read
// a text route through JSON (`/zen` fails); keep the fake's plain `Effect.succeed(found.reply(request))` (the three limits disagree).
describe("F3, the fake and the live client agree", () => {
  it.effect.prop(
    "for the repo read, /zen, the 404, a primary 403, a secondary 403 by retry-after and a bare refused 429, call through the fake and call through the live Layer on a stand-in fetch that answers as GitHub did give equal outcomes at the same TestClock time, the three limits a RateLimited",
    { drawn: drawn10 },
    ({ drawn }) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(drawn.limit.now * 1000);

        const full = `${drawn.owner}/${drawn.repo}`;
        const repo = { id: 1296269, full_name: full, private: false };
        const missing = { message: drawn.message, documentation_url: `https://docs.github.com/${drawn.documentation}` };
        const params = { owner: drawn.owner, repo: drawn.repo } as const;
        const json = { "content-type": "application/json; charset=utf-8" };

        const primary: Limited = {
          name: "a primary 403",
          status: 403,
          headers: {
            ...json,
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": String(drawn.limit.now + drawn.limit.wait),
            "x-ratelimit-resource": "core",
          },
          body: JSON.stringify({ message: `API rate limit exceeded for ${drawn.marker}.` }),
        };

        const secondary: Limited = {
          name: "a secondary 403 by retry-after",
          status: 403,
          headers: { ...json, "retry-after": String(drawn.limit.wait) },
          body: JSON.stringify({ message: drawn.message }),
        };

        const cases: ReadonlyArray<{
          readonly name: string;
          readonly program: Effect.Effect<unknown, GitHub.GitHubError | GitHub.RateLimited, GitHub.GitHub>;
          readonly fake: GitHubTest.Answer;
          readonly answer: Response;
          readonly limited?: true;
        }> = [
          {
            name: "the repo read",
            program: GitHub.call(GetRepo, { params }),
            fake: GitHubTest.answer(GetRepo, () => repo),
            answer: reply(JSON.stringify(repo, null, 2)),
          },
          {
            name: "/zen",
            program: GitHub.call(Zen, {}),
            fake: GitHubTest.answer(Zen, () => `${ZEN_TEXT} ${drawn.marker}`),
            answer: reply(`${ZEN_TEXT} ${drawn.marker}`, 200, { "content-type": "text/plain;charset=utf-8" }),
          },
          {
            name: "the 404",
            program: GitHub.call(GetRepo, { params }),
            fake: GitHubTest.refuse(GetRepo, { status: 404, ...missing }),
            answer: reply(JSON.stringify({ ...missing, status: "404" }), 404),
          },
          ...[primary, secondary].map((each) => ({
            name: each.name,
            program: GitHub.call(GetRepo, { params }),
            fake: rawAnswer(GetRepo.route, each),
            answer: reply(each.body, each.status, each.headers),
            limited: true as const,
          })),
          {
            name: "a bare refused 429",
            program: GitHub.call(GetRepo, { params }),
            fake: GitHubTest.refuse(GetRepo, { status: 429 }),
            answer: reply("{}", 429),
            limited: true,
          },
        ];

        for (const each of cases) {
          const viaFake = yield* each.program.pipe(
            Effect.provide(GitHubTest.layer([each.fake], { longestWait: "0 seconds" })),
            Effect.exit,
          );

          const viaLive = yield* through(each.program, { login: "ghp_login", apiUrl: `https://${drawn.host}` }, () =>
            each.answer.clone(),
          );

          const encoded = (error: GitHub.GitHubError | GitHub.RateLimited | undefined) =>
            Predicate.isTagged(error, "GitHubError")
              ? Schema.encodeSync(GitHub.GitHubError)(error)
              : Predicate.isTagged(error, "RateLimited")
                ? Schema.encodeSync(GitHub.RateLimited)(error)
                : error;

          const plain = (exit: Exit.Exit<unknown, GitHub.GitHubError | GitHub.RateLimited>) =>
            Exit.isSuccess(exit) ? { value: exit.value } : { failure: encoded(failure(exit)) };

          assert.deepStrictEqual(plain(viaLive.exit), plain(viaFake), each.name);

          if (each.limited === true) {
            expect(failure(viaLive.exit)?._tag, `${each.name}: a limit`).toBe("RateLimited");
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

// ---- 1946: the next page, over the live Layer

/** The `link` header GitHub sent for `GET /repos/octocat/Hello-World/branches?per_page=1` on 2026-11-28: its links name `/repositories/<id>`. */
const BRANCHES_LINK =
  '<https://api.github.com/repositories/1296269/branches?per_page=1&page=2>; rel="next", <https://api.github.com/repositories/1296269/branches?per_page=1&page=3>; rel="last"';

// H10. Plant: send to the link's URL (the second request goes to `/repositories/1296269/branches`); build the next URL from the
// link's origin (the `/api/v3` address loses its prefix).
describe("H10, the live Layer sends the next page to GitHub's own address", () => {
  it.effect.prop(
    "with the first reply carrying the link header GitHub sent, the second request goes to the address, then the route's own path, then the link's query, with the same authorization as the first",
    { drawn: drawn1 },
    ({ drawn }) =>
      Effect.gen(function* () {
        // vector: the link header GitHub sent for the branches of octocat/Hello-World on 2026-11-28; no generated text says what GitHub writes.
        const token = goodTokens(drawn.owner, drawn.count)[0]?.token ?? "";
        const path = "/repos/octocat/Hello-World/branches";

        for (const address of goodAddresses(drawn.address.host, drawn.address.port)) {
          const base = address.value.endsWith("/") ? address.value.slice(0, -1) : address.value;

          const run = yield* through(
            Stream.runCollect(
              GitHub.pages(ListBranches, { params: { owner: "octocat", repo: "Hello-World" }, query: { per_page: 1 } }),
            ),
            { login: token, apiUrl: address.value },
            (_seen, index) =>
              index === 0
                ? reply(JSON.stringify([{ name: "master" }]), 200, {
                    "content-type": "application/json; charset=utf-8",
                    link: BRANCHES_LINK,
                  })
                : reply(JSON.stringify([{ name: "octocat-patch-1" }])),
          );

          expect(Exit.isSuccess(run.exit), address.name).toBe(true);

          assert.deepStrictEqual(
            run.seen.map((each) => each.url),
            [new URL(`${base}${path}?per_page=1`).href, new URL(`${base}${path}?per_page=1&page=2`).href],
            address.name,
          );

          expect(run.seen[1]?.headers.authorization, `${address.name}: the same token`).toBe(
            run.seen[0]?.headers.authorization,
          );

          expect(run.seen[1]?.headers.authorization, `${address.name}: the login's token`).toBe(`Bearer ${token}`);
        }
      }),
    { arbitrary: { seed: SEED, runs: 50 } },
  );
});

const drawn11 = Arbitrary.all({ address: addresses, login: drawn });

/** The token route's answer, as GitHub sends it. */
const tokenAnswer = (token: string) =>
  reply(JSON.stringify({ token, expires_at: "2026-12-01T00:00:00Z", repository_selection: "all" }), 201);

// H11. Plant: give auth-app its default `request` (global `fetch`): the stand-in never sees the token ask, and every class goes red.
// Send the token ask's redirect with the JWT to the other host: the redirect class goes red.
describe("H11, the live Layer logs in through its own client", () => {
  it.effect.prop(
    "App and installation logins send their check to the address plus the route's path, with our accept, API date, user agent and Bearer <the App's JWT>, the token ask with exactly the narrowing asked; a redirect off the origin drops the JWT; the next call carries Bearer <the installation token>, or the JWT for the App",
    { drawn: drawn11 },
    ({ drawn: draw }) =>
      Effect.gen(function* () {
        const pair = keyAt(draw.login.key);
        const token = issuedToken(draw.login.appId, 0);
        const isJwt = (header: string | undefined) => {
          const jwt = header?.startsWith("Bearer ") === true ? readJwt(header.slice(7), pair.publicPem) : undefined;

          return jwt?.verified === true && jwt.claims.iss === draw.login.appId;
        };

        for (const address of goodAddresses(draw.address.host, draw.address.port)) {
          const base = address.value.endsWith("/") ? address.value.slice(0, -1) : address.value;

          for (const each of narrowings(draw.login)) {
            const label = `${address.name}, ${each.name}`;

            const run = yield* through(
              GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } }),
              { login: "", as: installation(draw.login, pair.privatePem, each), apiUrl: address.value },
              (_seen, index) => (index === 0 ? tokenAnswer(token) : reply(JSON.stringify(REPO_JSON))),
            );

            const [ask, call] = run.seen;

            expect(Exit.isSuccess(run.exit), label).toBe(true);
            expect(run.seen, `${label}: the ask, then the call`).toHaveLength(2);
            expect(ask?.method, label).toBe("POST");
            expect(ask?.url, `${label}: the token route at the address`).toBe(
              new URL(`${base}/app/installations/${draw.login.installationId}/access_tokens`).href,
            );
            expect(isJwt(ask?.headers.authorization), `${label}: the ask goes as the App`).toBe(true);
            expect(ask?.headers.accept, label).toBe("application/vnd.github+json");
            expect(ask?.headers["x-github-api-version"], label).toBe(API_VERSION);
            expect(ask?.headers["user-agent"], label).toBe("kalfa-github");
            expect(ask?.redirect, `${label}: fetch follows no redirect itself`).toBe("manual");
            expect(JSON.parse(ask?.body ?? "{}"), `${label}: the narrowing`).toStrictEqual({
              ...(each.repositories === undefined ? {} : { repositories: [...each.repositories] }),
              ...(each.permissions === undefined ? {} : { permissions: { ...each.permissions } }),
            });
            expect(call?.url, label).toBe(new URL(`${base}${repoPath("o", "r")}`).href);
            expect(call?.headers.authorization, `${label}: the call goes with the installation token`).toBe(
              `Bearer ${token}`,
            );
          }

          const asApp = yield* through(
            GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } }),
            { login: "", as: app(draw.login, pair.privatePem), apiUrl: address.value },
            (_seen, index) =>
              index === 0 ? reply(JSON.stringify({ id: draw.login.appId })) : reply(JSON.stringify(REPO_JSON)),
          );

          expect(Exit.isSuccess(asApp.exit), `${address.name}: the App`).toBe(true);
          expect(asApp.seen[0]?.url, `${address.name}: GET /app at the address`).toBe(new URL(`${base}/app`).href);
          expect(asApp.seen[0]?.method, address.name).toBe("GET");
          expect(isJwt(asApp.seen[0]?.headers.authorization), `${address.name}: GET /app goes as the App`).toBe(true);
          expect(isJwt(asApp.seen[1]?.headers.authorization), `${address.name}: the call goes as the App`).toBe(true);

          // A redirect of the token ask to another host: the hop carries no JWT, and the login fails on what that host says.
          const away = yield* through(
            Effect.void,
            { login: "", as: installation(draw.login, pair.privatePem), apiUrl: address.value },
            (_seen, index) =>
              index === 0
                ? reply(null, 307, { location: `https://${draw.address.other}/elsewhere` })
                : reply(JSON.stringify({ message: "Not Found" }), 404),
          );

          expect(away.seen, `${address.name}: the ask and its hop`).toHaveLength(2);
          expect(away.seen[1]?.url, address.name).toBe(`https://${draw.address.other}/elsewhere`);
          expect(
            Object.hasOwn(away.seen[1]?.headers ?? {}, "authorization"),
            `${address.name}: no JWT off the origin`,
          ).toBe(false);
          expect(Exit.isFailure(away.exit), `${address.name}: the login fails`).toBe(true);
        }
      }),
    { arbitrary: { seed: SEED, runs: 5 } },
  );
});

// ---- 2677: a rate limit fails as RateLimited, read from the reply

/** The stand-in's answer for a class's reply: a `Response` with its status, headers and body (no body for a 304 or an empty one). */
const answering = (sent: Limited) => () => reply(sent.body === "" ? null : sent.body, sent.status, sent.headers);

/** A repository read, by hand through `send` and through `call`: the route text is not the path, so a limit naming the path is seen. */
const repoReads = (): ReadonlyArray<{
  readonly name: string;
  readonly program: Effect.Effect<unknown, GitHub.GitHubError | GitHub.RateLimited, GitHub.GitHub>;
}> => [
  { name: "send", program: send(makeRequest({ method: "GET", path: repoPath("o", "r"), auth: GitHub.Auth.None() })) },
  { name: "call", program: GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } }) },
];

// H12. Plant: Octokit's rule alone, no retry-after step and no bare 429 (the retry-after-alone and bare-429 classes give
// ClientError); `operation: request.path`; read `x-ratelimit-used` as the resource (y red); always set `resource` (y's absent
// class red).
describe("H12, a limit is RateLimited", () => {
  it.effect.prop(
    "over the live Layer, send and call on each limit GitHub sends fail with RateLimited naming the route text and the limit's kind, with resource exactly when GitHub sent one that is not empty; never a ClientError, never a defect; one request",
    { drawn: limitDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(drawn.now * 1000);

        for (const each of limits(drawn)) {
          for (const resource of resources(drawn.marker)) {
            for (const read of repoReads()) {
              const label = `${each.name}, ${resource.name}, ${read.name}`;
              const run = yield* through(read.program, { login: "ghp_login" }, answering(withResource(each, resource)));
              const held = failure(run.exit);
              const sent = resource.header === undefined || resource.header === "" ? undefined : resource.header;

              expect(held?._tag, label).toBe("RateLimited");
              expect(run.seen, `${label}: one request`).toHaveLength(1);

              if (Predicate.isTagged(held, "RateLimited")) {
                expect(held.operation, label).toBe("GET /repos/{owner}/{repo}");
                expect(held.limit, label).toBe(each.limit);
                expect(Object.hasOwn(held, "resource"), `${label}: a resource exactly when sent`).toBe(
                  sent !== undefined,
                );
                expect(held.resource, label).toBe(sent);
              }
            }
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 40 } },
  );
});

// H13. Plant: a fallback of 0 seconds (t's fallback red); read the reset as milliseconds; primary takes retry-after first (t's
// primary with both red); secondary skips the reset step (t's spent secondary red); `Number(retry-after) || 60` (t's dates give 60
// seconds); `DateTime.makeUnsafe` for the reset (w's huge reset dies); `Date.now()` for `DateTime.now` (every until off the drawn
// now); no clamp to now (t's past classes red).
describe("H13, the wait", () => {
  it.effect.prop(
    "on 403 and 429, each limit's until is the time the docs' order gives, from the drawn now on TestClock: retry-after or the reset by the limit's kind, never before now, else one minute; a header that holds no time falls to the next step and never dies",
    { drawn: limitDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(drawn.now * 1000);

        for (const status of [403, 429]) {
          for (const each of [...waits(drawn), ...noTimes(drawn)]) {
            const label = `${status}, ${each.name}`;

            const run = yield* through(
              repoReads()[0]?.program ?? Effect.void,
              { login: "ghp_login" },
              answering({ name: each.name, status, headers: each.headers, body: each.body }),
            );

            const held = failure(run.exit);

            expect(held?._tag, label).toBe("RateLimited");

            if (Predicate.isTagged(held, "RateLimited")) {
              expect(DateTime.toEpochMillis(held.until), label).toBe(each.until * 1000);
            }
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 40 } },
  );
});

// H14. Plant: `Number(remaining) === 0` for spent (x's remaining "" and "00" are limits); check the headers before the status
// (x's 200 with every sign fails); read "API rate limit exceeded" in the message (x's text-only 403 is a limit);
// `SECONDARY = /secondary/i` (z's near misses are limits); read the whole body for the text (z's documentation_url class); drop
// the `i` flag (z's odd case is no limit).
describe("H14, not a limit", () => {
  it.effect.prop(
    "a reply that is not a limit comes through send as the stand-in made it, and through call on a 4xx as the ClientError of GitHub's body; GitHub's secondary text in any case and place is a secondary limit",
    { drawn: limitDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(drawn.now * 1000);

        for (const each of [...notLimits(drawn), ...secondaryMisses(drawn.marker)]) {
          const make = answering(each);
          const expected = make();
          const [bySend, byCall] = repoReads();

          const sent = yield* through(bySend?.program ?? Effect.void, { login: "ghp_login" }, make);
          const got = Exit.isSuccess(sent.exit) ? sent.exit.value : undefined;

          assert.deepStrictEqual(
            got,
            { status: each.status, headers: Object.fromEntries(expected.headers), body: each.body },
            `${each.name}: the reply as it was`,
          );

          if (each.status >= 400 && each.status < 500) {
            const called = yield* through(byCall?.program ?? Effect.void, { login: "ghp_login" }, make);
            const held = reasonHeld(called.exit);
            const body: unknown = JSON.parse(each.body);

            expect(held?.reason._tag, each.name).toBe("ClientError");

            if (held?.reason._tag === "ClientError") {
              expect(held.reason.status, each.name).toBe(each.status);
              expect(held.reason.message, each.name).toBe(
                Predicate.hasProperty(body, "message") ? body.message : undefined,
              );
            }
          }
        }

        for (const each of secondaryHits(drawn.marker)) {
          const run = yield* through(repoReads()[0]?.program ?? Effect.void, { login: "ghp_login" }, answering(each));
          const held = failure(run.exit);

          expect(held?._tag, each.name).toBe("RateLimited");
          expect(Predicate.isTagged(held, "RateLimited") ? held.limit : undefined, each.name).toBe("secondary");
        }
      }),
    { arbitrary: { seed: SEED, runs: 40 } },
  );
});

const drawn15 = Arbitrary.all({ limit: limitDraws, login: drawn });

// H15. Plant: in login.ts's `asLoginFailure`, wrap `RateLimited` as `LoginFailed` (every class red). Seen red once by hand and
// undone, so login.ts is unchanged.
describe("H15, a limit at the login's check", () => {
  it.effect.prop(
    "an App or installation Layer whose check GitHub answers with a limit fails to build with RateLimited naming GET /app or the token route, never LoginFailed",
    { drawn: drawn15 },
    ({ drawn: draw }) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(draw.limit.now * 1000);

        const pair = keyAt(draw.login.key);

        for (const each of limits(draw.limit)) {
          const logins = [
            { name: "the App", as: app(draw.login, pair.privatePem), route: "GET /app" },
            {
              name: "an installation",
              as: installation(draw.login, pair.privatePem),
              route: "POST /app/installations/{installation_id}/access_tokens",
            },
          ];

          for (const login of logins) {
            const label = `${login.name}, ${each.name}`;
            const run = yield* through(Effect.void, { login: "", as: login.as }, answering(each));
            const held = failure(run.exit);

            expect(held?._tag, label).toBe("RateLimited");
            expect(held?.operation, label).toBe(login.route);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});

// ---- 1949: a rate limit is waited out, then the request is sent again

/** A failure as plain data, so two runs' failures compare. */
const plainOf = (exit: Exit.Exit<unknown, GitHub.GitHubError | GitHub.RateLimited>) => {
  if (Exit.isSuccess(exit)) {
    return { value: exit.value };
  }

  const held = failure(exit);

  return {
    failure: Predicate.isTagged(held, "GitHubError")
      ? Schema.encodeSync(GitHub.GitHubError)(held)
      : Predicate.isTagged(held, "RateLimited")
        ? Schema.encodeSync(GitHub.RateLimited)(held)
        : Cause.pretty(exit.cause),
  };
};

/** Whether a run ended as the case says, at the drawn `now` in ms. */
const endsAs = (
  exit: Exit.Exit<unknown, GitHub.GitHubError | GitHub.RateLimited>,
  ends: Ending,
  now: number,
  label: string,
) => {
  const held = failure(exit);

  switch (ends._tag) {
    case "Repo":
      expect(Exit.isSuccess(exit) ? exit.value : plainOf(exit), `${label}: the repository`).toStrictEqual(REPO_ANSWER);
      break;
    case "GitHubError":
      expect(Predicate.isTagged(held, "GitHubError") ? held.reason._tag : plainOf(exit), label).toBe(ends.reason);
      break;
    case "RateLimited":
      expect(held?._tag, label).toBe("RateLimited");

      if (Predicate.isTagged(held, "RateLimited")) {
        expect(held.operation, label).toBe(GetRepo.route);
        expect(held.limit, label).toBe(ends.limit);
        expect(DateTime.toEpochMillis(held.until), `${label}: GitHub's time, with no margin`).toBe(now + ends.until);
        expect(Object.hasOwn(held, "resource"), `${label}: a resource exactly when sent`).toBe(
          ends.resource !== undefined,
        );
        expect(held.resource, label).toBe(ends.resource);
      }
  }
};

/**
 * Runs one case through the live Layer and, unless it is the live client's only, through the fake, at the same settings, and
 * checks each: when each request was sent, that each resend is the first request again, how the call ended, that no wait passed
 * the clock beyond the last send, and that the two agree.
 */
const holds = (each: WaitCase, now: number) =>
  Effect.gen(function* () {
    const program = GitHub.call(
      GetRepo,
      { params: { owner: "o", repo: "r" } },
      each.token === undefined ? undefined : { token: Redacted.make(each.token) },
    );

    const longestWait = each.longest === undefined ? undefined : longestText(each.longest);

    yield* TestClock.setTime(now);

    const live = yield* waitedLive(
      program,
      { login: "ghp_login", longestWait: longestWait ?? longestText(DEFAULT_LONGEST) },
      stepAnswer(each.steps),
    );

    const runs = [{ name: "live", run: live }];

    if (each.liveOnly === undefined) {
      yield* TestClock.setTime(now);
      runs.push({ name: "fake", run: yield* waitedFake(program, [stepped(GetRepo.route, each.steps)], longestWait) });
    }

    for (const { name, run } of runs) {
      const label = `${each.name}, ${name}`;

      expect(
        run.sent.map(({ at }) => at - now),
        `${label}: when each request was sent`,
      ).toStrictEqual(each.sends);

      for (const later of run.sent.slice(1)) {
        assert.deepStrictEqual(later.request, run.sent[0]?.request, `${label}: the same request again`);
      }

      endsAs(run.exit, each.ends, now, label);

      // No wait runs past the last send: a call that gives up does so with no sleep.
      expect(
        run.slept.filter((millis) => millis > 0).reduce((total, millis) => total + millis, 0),
        `${label}: the waits`,
      ).toBe(each.sends.at(-1) ?? 0);
    }

    if (runs.length === 2) {
      assert.deepStrictEqual(
        plainOf(live.exit),
        plainOf(runs[1]?.run.exit ?? live.exit),
        `${each.name}: the two agree`,
      );
    }
  });

// 3006: the same reply supplies the evidence, regardless of the receiving clock.
const serverNow = 1_767_225_600_000; // Thu, 01 Jan 2026 00:00:00 GMT
const received = serverNow + 400;
const httpDate = "Thu, 01 Jan 2026 00:00:00 GMT";
const future = "Thu, 01 Jan 2026 00:00:12 GMT";
const spent = { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String((serverNow + 12_000) / 1000) };
const anchors = [{}, { date: "" }, { date: "Thu, 31 Feb 2026 00:00:00 GMT" }, { date: "2026-01-01T00:00:00Z" }];
const badTiming = ["", "junk", "-1", "1.5", "0x10", "9".repeat(50)];

const clockReply = (headers: GitHub.Reply["headers"], status = 403, message = "API rate limit exceeded"): Limited => ({
  name: `${status} ${message}: ${JSON.stringify(headers)}`,
  status,
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify({ message }),
});
const secondary = (headers: GitHub.Reply["headers"]) => clockReply(headers, 403, "secondary rate limit exceeded");
const repoReply = { ...clockReply({}, 200), body: JSON.stringify(REPO_ANSWER) };

const clockRuns = <A>(
  steps: ReadonlyArray<Step>,
  budget: number,
  wallOffset: (at: number) => number,
  program: Effect.Effect<A, GitHub.GitHubError | GitHub.RateLimited, GitHub.GitHub>,
) =>
  Effect.gen(function* () {
    const longestWait = longestText(budget);
    yield* TestClock.setTime(received);
    const live = yield* waitedLive(
      program,
      { login: "ghp_login", longestWait },
      stepAnswer(steps),
      undefined,
      wallOffset,
    );
    yield* TestClock.setTime(received);
    const fake = yield* waitedFake(program, [stepped(GetRepo.route, steps)], longestWait, wallOffset);

    return [live, fake];
  });

const clockRead = GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } });

it.effect("vector: typed rate-limit timing uses matching clock evidence and preserves the old error shape", () =>
  Effect.gen(function* () {
    const old = new GitHub.RateLimited({
      operation: GetRepo.route,
      until: DateTime.makeUnsafe(serverNow),
      limit: "primary",
    });
    const encode = Schema.encodeSync(GitHub.RateLimited);
    const decode = Schema.decodeUnknownSync(GitHub.RateLimited);
    const legacy = encode(old);
    expect(Object.hasOwn(old, "wait")).toBe(false);
    expect(Object.hasOwn(legacy, "wait")).toBe(false);
    expect(Object.hasOwn(decode(legacy), "wait")).toBe(false);
    expect(encode(decode(legacy))).toStrictEqual(legacy);
    const withWait = decode({ ...legacy, wait: 13_000 });
    expect.soft(withWait).toMatchObject({ wait: Duration.seconds(13) });
    expect.soft(encode(withWait)).toStrictEqual({ ...legacy, wait: 13_000 });
    for (const wait of [-1, Infinity, NaN]) {
      expect
        .soft(
          Option.isNone(Schema.decodeUnknownOption(GitHub.RateLimited)({ ...legacy, wait })),
          `${wait} is not a wait`,
        )
        .toBe(true);
    }

    const cases: Array<
      readonly [Limited, number | undefined | ((skew: number) => number), GitHub.RateLimited["limit"]]
    > = [
      ...[httpDate, "Thursday, 01-Jan-26 00:00:00 GMT", "Thu Jan  1 00:00:00 2026"].map(
        (date) => [clockReply({ ...spent, date }), 13_000, "primary"] as const,
      ),
      [secondary({ ...spent, date: httpDate }), 13_000, "secondary"],
      ...[future, "Thursday, 01-Jan-26 00:00:12 GMT", "Thu Jan  1 00:00:12 2026"].map(
        (time) => [clockReply({ date: httpDate, "retry-after": time }), 13_000, "secondary"] as const,
      ),
      [clockReply({ ...spent, date: future }), 1_000, "primary"],
      [clockReply({ ...spent, date: "Thu, 01 Jan 2026 00:00:13 GMT" }), 1_000, "primary"],
      [clockReply({ date: future, "retry-after": httpDate }), 1_000, "secondary"],
      [clockReply({ date: httpDate, "retry-after": httpDate }), 1_000, "secondary"],
      [clockReply({}, 429), 61_000, "secondary"],
      ...[{}, { "x-ratelimit-remaining": "1" }, { "x-ratelimit-remaining": "00" }].map(
        (remaining) =>
          [secondary({ "x-ratelimit-reset": spent["x-ratelimit-reset"], ...remaining }), 61_000, "secondary"] as const,
      ),
      [
        secondary({
          "x-ratelimit-remaining": "1",
          "x-ratelimit-reset": spent["x-ratelimit-reset"],
          "retry-after": "5",
        }),
        6_000,
        "secondary",
      ],
      ...badTiming.flatMap((value) => [
        [secondary({ "retry-after": value }), 61_000, "secondary"] as const,
        [clockReply({ ...spent, "x-ratelimit-reset": value, "retry-after": "3" }), 4_000, "primary"] as const,
        [clockReply({ ...spent, "x-ratelimit-reset": value, "retry-after": value }), 61_000, "primary"] as const,
      ]),
    ];
    for (const date of anchors) {
      cases.push(
        [clockReply({ ...spent, ...date }), undefined, "primary"],
        [clockReply({ ...date, "retry-after": future }), undefined, "secondary"],
      );
    }
    for (const date of [anchors[0], anchors[2], { date: httpDate }]) {
      cases.push(
        [clockReply({ ...date, "retry-after": "0" }), 1_000, "secondary"],
        [clockReply({ ...date, "retry-after": "5" }), 6_000, "secondary"],
      );
    }
    for (const [answer, kind] of [
      [clockReply, "primary"],
      [secondary, "secondary"],
    ] as const) {
      cases.push(
        [answer({ ...spent, date: httpDate, "retry-after": "8" }), 13_000, kind],
        [answer({ ...spent, date: httpDate, "retry-after": "15" }), 16_000, kind],
        [answer({ ...spent, date: httpDate, "retry-after": "Thu, 01 Jan 2026 00:00:15 GMT" }), 16_000, kind],
      );
    }
    // Without Date, primary's legacy delay wins behind the server, numeric advice wins ahead.
    cases.push(
      [
        clockReply({ ...spent, "retry-after": "5" }),
        (skew) => (skew > 0 ? 6_000 : skew < 0 ? 192_600 : 12_600),
        "primary",
      ],
      [secondary({ ...spent, "retry-after": "5" }), 6_000, "secondary"],
    );

    for (const offset of [0, 180_000, -180_000]) {
      for (const [step, measured, kind] of cases) {
        const wait = typeof measured === "function" ? measured(offset) : measured;
        for (const { exit, sent, slept } of yield* clockRuns([step], 0, () => offset, clockRead)) {
          const label = `${offset}ms host skew, ${step.name}`;
          const held = failure(exit);
          expect(held?._tag, label).toBe("RateLimited");
          if (Predicate.isTagged(held, "RateLimited")) {
            expect(held.limit, label).toBe(kind);
            const wire = encode(held);
            if (wait === undefined) {
              expect.soft(wire, label).not.toHaveProperty("wait");
            } else {
              expect.soft(wire, label).toHaveProperty("wait", wait);
            }
          }
          expect(
            sent.map(({ at }) => at - received),
            label,
          ).toStrictEqual([0]);
          expect(slept, label).toStrictEqual([]);
        }
      }
    }
  }),
);

it.effect("vector: the client waits after the reply and hands off the last limit without sleeping out of budget", () =>
  Effect.gen(function* () {
    const absolute = clockReply({ ...spent, date: httpDate });
    const limitedAgain = clockReply({ "retry-after": "4", "x-ratelimit-resource": "search" });
    const unanchored = [clockReply({ ...spent, date: "invalid" }), clockReply({ "retry-after": future })];
    const observe = (
      steps: ReadonlyArray<Step>,
      budget: number,
      offset: (at: number) => number,
      slept: ReadonlyArray<number>,
      end: string,
    ) =>
      Effect.gen(function* () {
        for (const run of yield* clockRuns(steps, budget, offset, clockRead)) {
          const label = `${steps[0] === "fails" ? "drop" : steps[0]?.name}; budget ${budget}; host offset ${offset(received)}`;
          const sends = slept.reduce<Array<number>>((times, delay) => [...times, (times.at(-1) ?? 0) + delay], [0]);
          expect
            .soft(
              run.sent.map(({ at }) => at - received),
              label,
            )
            .toStrictEqual(sends);
          expect.soft(run.slept, label).toStrictEqual(slept);
          const error = failure(run.exit);
          const outcome = Predicate.isTagged(error, "GitHubError") ? error.reason._tag : error?._tag;
          expect.soft(Exit.isSuccess(run.exit) ? "Repo" : outcome, label).toBe(end);
          if (Predicate.isTagged(error, "RateLimited") && steps[1] === limitedAgain) {
            expect.soft(error.resource, label).toBe("search");
            expect.soft(Schema.encodeSync(GitHub.RateLimited)(error), label).toHaveProperty("wait", 5_000);
          }
        }
      });

    for (const offset of [0, 180_000, -180_000]) {
      for (const budget of [0, 12_999, 13_000, 13_001]) {
        yield* observe(
          [absolute, repoReply],
          budget,
          () => offset,
          budget < 13_000 ? [] : [13_000],
          budget < 13_000 ? "RateLimited" : "Repo",
        );
      }
      for (const reply of [
        secondary({ ...spent, date: httpDate }),
        clockReply({ date: httpDate, "retry-after": future }),
      ]) {
        yield* observe([reply, repoReply], 13_000, () => offset, [13_000], "Repo");
      }
      const legacy = offset === 180_000 ? 1_000 : offset === 0 ? 12_600 : 192_600;
      for (const reply of unanchored) {
        yield* observe([reply, repoReply], legacy, () => offset, [legacy], "Repo");
      }
      // A wall-only step back would make Schedule's elapsed time negative and grant the second retry.
      yield* observe(
        [absolute, limitedAgain, repoReply],
        17_999,
        (at) => offset - (at > received ? 180_000 : 0),
        [13_000],
        "RateLimited",
      );
    }
    for (const refused of [
      clockReply({}),
      clockReply({ "x-ratelimit-reset": spent["x-ratelimit-reset"] }),
      ...badTiming.map((value) => clockReply({ "retry-after": value })),
      clockReply({ "retry-after": "1" }, 503),
    ]) {
      yield* observe(
        [refused, repoReply],
        60_000,
        () => 180_000,
        [],
        refused.status === 503 ? "ServerError" : "ClientError",
      );
    }

    const twice = GitHub.GitHub.use((github) => {
      const ask = github.send(makeRequest({ method: "GET", path: repoPath("o", "r"), auth: GitHub.Auth.None() }));

      return Effect.andThen(ask, ask);
    });
    for (const run of yield* clockRuns([absolute, repoReply, absolute, repoReply], 13_000, () => 180_000, twice)) {
      expect.soft(Exit.isSuccess(run.exit)).toBe(true);
      expect.soft(run.slept).toStrictEqual([13_000, 13_000]);
      expect.soft(run.sent.map(({ at }) => at - received)).toStrictEqual([0, 13_000, 13_000, 26_000]);
    }
  }),
);

it.effect("vector: zero budget refuses an unanchored limit even after its legacy delay reaches zero", () =>
  Effect.gen(function* () {
    const steps = [clockReply({ ...spent, "x-ratelimit-resource": "core" }), repoReply];
    const options = { login: "ghp_login", longestWait: "0 seconds" };
    // Past the reset plus margin, without advancing monotonic time.
    const wallStep = () => stepWallAfterSample(20_000);
    yield* TestClock.setTime(received);
    const live = yield* waitedLive(clockRead, options, stepAnswer(steps), undefined, wallStep());
    yield* TestClock.setTime(received);
    const fake = yield* waitedFake(clockRead, [stepped(GetRepo.route, steps)], "0 seconds", wallStep());

    for (const { sent, slept, exit } of [live, fake]) {
      expect(sent.map(({ at }) => at - received)).toStrictEqual([0]);
      expect(slept).toStrictEqual([]);
      expect(failure(exit)).toStrictEqual(
        new GitHub.RateLimited({
          operation: GetRepo.route,
          limit: "primary",
          until: DateTime.makeUnsafe(serverNow + 12_000),
          resource: "core",
        }),
      );
    }
  }),
);

it.effect("vector: the first reply's transit does not spend an exactly fitting retry budget", () =>
  Effect.gen(function* () {
    const sentFirst = yield* Deferred.make<void>();
    const releaseFirst = yield* Deferred.make<void>();
    const answer = stepAnswer([clockReply({ ...spent, date: httpDate }), repoReply]);
    yield* TestClock.setTime(serverNow);
    const run = yield* Effect.forkChild(
      waitedLive(clockRead, { login: "ghp_login", longestWait: "13 seconds" }, async (seen, index) => {
        if (index === 0) {
          Deferred.doneUnsafe(sentFirst, Effect.void);
          await Effect.runPromise(Deferred.await(releaseFirst));
        }

        return answer(seen, index);
      }),
    );

    yield* Deferred.await(sentFirst);
    yield* TestClock.adjust("400 millis");
    yield* Deferred.succeed(releaseFirst, undefined);
    const { sent, slept, exit } = yield* Fiber.join(run);

    expect(sent.map(({ at }) => at - serverNow)).toStrictEqual([0, 13_400]);
    expect(slept).toStrictEqual([13_000]);
    expect(exit).toStrictEqual(Exit.succeed(REPO_ANSWER));
  }),
);

// W1. Plant: no margin (each resend comes at GitHub's time, a second early); wait `retry-after` from the header and not `until`
// (the past reset resends at once); the wait only in GitHubLive.ts (the fake gives RateLimited); `Date.now()` for the delay (the
// clock moves nothing).
describe("W1, waits, then sends again", () => {
  it.effect.prop(
    "for each limit then answer, the second request goes exactly one second past GitHub's time, is the first request again, and the call ends as the second reply says; the live client and the fake agree, at a drawn longest wait and at the default",
    { drawn: waitDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const each of limitThenAnswer(drawn)) {
          yield* holds(each, drawn.now * 1000);
        }
      }),
    { arbitrary: { seed: SEED, runs: 40 } },
  );
});

// W2. Plant: compare GitHub's time with no margin against the longest wait (the margin-only case waits); sleep first, check after
// (the call needs the clock); put the margin into `until` (the failure's until is a second late).
describe("W2, past the longest wait fails at once", () => {
  it.effect.prop(
    "a limit whose wake is past the longest wait fails with the first reply's RateLimited, with one request and no wait",
    { drawn: waitDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const each of pastTheLimit(drawn)) {
          yield* holds(each, drawn.now * 1000);
        }
      }),
    { arbitrary: { seed: SEED, runs: 40 } },
  );
});

// W3. Plant: `<` in place of `<=` (the edge fails).
describe("W3, the edge waits", () => {
  it.effect.prop(
    "a wake exactly the longest wait away waits, and the request goes again at the wake",
    { drawn: waitDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const each of atTheEdge(drawn)) {
          yield* holds(each, drawn.now * 1000);
        }
      }),
    { arbitrary: { seed: SEED, runs: 40 } },
  );
});

// W4. Plant: the longest wait on each wait alone (the second-alone-fits case waits); `times: 1` (the two-wait cases fail after
// one); `elapsed` left out of the check (the 3 m 2 s case waits three times).
describe("W4, the longest wait is on all the waiting", () => {
  it.effect.prop(
    "a chain of limits waits while all the waiting of the request stays within the longest wait, and fails with the limit that would pass it",
    { drawn: waitDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const each of chains(drawn)) {
          yield* holds(each, drawn.now * 1000);
        }
      }),
    { arbitrary: { seed: SEED, runs: 40 } },
  );
});

// W5. Plant: `Effect.retry` with no check of the tag (the 500 and the failed exchange are sent again).
describe("W5, nothing else is sent again", () => {
  it.effect.prop(
    "a reply that is not a limit, a failed exchange and a token no header carries end as before, with one request (none for the token)",
    { drawn: waitDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const each of notWaited(drawn)) {
          yield* holds(each, drawn.now * 1000);
        }
      }),
    { arbitrary: { seed: SEED, runs: 40 } },
  );
});

/** The `github.call` span's attributes, by name. */
const callAttributes = (spans: ReadonlyArray<Tracer.Span>): ReadonlyMap<string, unknown> =>
  spans.find((span) => span.name === "github.call")?.attributes ?? new Map();

const WAIT_KEYS = ["kalfa.github.waits", "kalfa.github.waited"] as const;

const LIMIT_KEYS = ["kalfa.github.limit", "kalfa.github.until", "kalfa.github.resource"] as const;

// W6. Plant: the status set only in `read` (the given-up case has no status); `waits: 0` on every call (the plain call has it);
// put the path in the span (the path shows).
describe("W6, the span", () => {
  it.effect.prop(
    "a call that waited has the wait count, the time waited in ms and the last status; a call that gave up has the limited reply's status, the limit, GitHub's time and the resource when sent, and no wait count; a call that met no limit has no wait or limit key; no span shows the path, the query or the token",
    { drawn: waitDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        const now = drawn.now * 1000;
        const owner = `qz9${drawn.marker.replace(/[^A-Za-z0-9]/gu, "")}`;
        const token = `ghp_zq${owner}`;
        const program = GitHub.call(GetRepo, { params: { owner, repo: "r" } });
        const wait = 1 + ((drawn.wait - 1) % 899);
        const resourced: Limited = {
          ...retryAfter(wait, 403),
          headers: { ...retryAfter(wait, 403).headers, "x-ratelimit-resource": "search" },
        };
        const ok = { name: "a 200", status: 200, headers: {}, body: JSON.stringify(REPO_ANSWER) };

        const cases: ReadonlyArray<{
          readonly name: string;
          readonly steps: ReadonlyArray<Step>;
          readonly longest: number;
          readonly attributes: Readonly<Record<string, unknown>>;
          readonly absent: ReadonlyArray<string>;
        }> = [
          {
            name: "waited once",
            steps: [retryAfter(wait), ok],
            longest: DEFAULT_LONGEST,
            attributes: {
              "http.response.status_code": 200,
              "kalfa.github.waits": 1,
              "kalfa.github.waited": (wait + 1) * 1000,
            },
            absent: [],
          },
          {
            name: "waited twice",
            steps: [retryAfter(wait), retryAfter(drawn.other), ok],
            longest: (wait + drawn.other + 2) * 1000,
            attributes: {
              "http.response.status_code": 200,
              "kalfa.github.waits": 2,
              "kalfa.github.waited": (wait + drawn.other + 2) * 1000,
            },
            absent: [],
          },
          {
            name: "gave up, with a resource",
            steps: [resourced, ok],
            longest: wait * 1000,
            attributes: {
              "http.response.status_code": 403,
              "kalfa.github.limit": "secondary",
              "kalfa.github.until": new Date(now + wait * 1000).toISOString(),
              "kalfa.github.resource": "search",
            },
            absent: WAIT_KEYS,
          },
          {
            name: "gave up, with no resource",
            steps: [retryAfter(wait), ok],
            longest: 0,
            attributes: {
              "http.response.status_code": 429,
              "kalfa.github.limit": "secondary",
              "kalfa.github.until": new Date(now + wait * 1000).toISOString(),
            },
            absent: [...WAIT_KEYS, "kalfa.github.resource"],
          },
          {
            // A primary limit with its resource, waited out, then a bare 429 the call gives up on: the span says the last.
            name: "gave up on the second limit, the first had a resource",
            steps: [
              {
                ...retryAfter(wait, 403),
                headers: {
                  "x-ratelimit-remaining": "0",
                  "x-ratelimit-reset": String(drawn.now + wait),
                  "x-ratelimit-resource": "core",
                },
              },
              { name: "a bare 429", status: 429, headers: {}, body: "" },
              ok,
            ],
            longest: (wait + 1 + 60) * 1000,
            attributes: {
              "http.response.status_code": 429,
              "kalfa.github.limit": "secondary",
              "kalfa.github.until": new Date(now + (wait + 1 + 60) * 1000).toISOString(),
              "kalfa.github.waits": 1,
            },
            absent: ["kalfa.github.resource"],
          },
          {
            name: "met no limit",
            steps: [ok],
            longest: DEFAULT_LONGEST,
            attributes: { "http.response.status_code": 200 },
            absent: [...WAIT_KEYS, ...LIMIT_KEYS],
          },
        ];

        for (const each of cases) {
          yield* TestClock.setTime(now);
          const live = yield* waitedLive(
            program,
            { login: token, longestWait: longestText(each.longest) },
            stepAnswer(each.steps),
          );

          yield* TestClock.setTime(now);
          const fake = yield* waitedFake(program, [stepped(GetRepo.route, each.steps)], longestText(each.longest));

          for (const { name, run } of [
            { name: "live", run: live },
            { name: "fake", run: fake },
          ]) {
            const label = `${each.name}, ${name}`;
            const attributes = callAttributes(run.spans);

            for (const [key, value] of Object.entries(each.attributes)) {
              expect(attributes.get(key), `${label}: ${key}`).toStrictEqual(value);
            }

            for (const key of each.absent) {
              expect(attributes.has(key), `${label}: no ${key}`).toBe(false);
            }

            expect(
              showsAny(run.spans.map(spanText), [repoPath(owner, "r"), owner, ...tokenForms(token)]),
              `${label}: no path, query or token`,
            ).toEqual([]);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

const drawn16 = Arbitrary.all({ wait: waitDraws, login: drawn });

/** A page of branches, as the stand-in answers page `page` of `count`: its names, and a `link` to the next page but the last. */
const branchPage = (page: number, count: number): Response =>
  reply(JSON.stringify([{ name: `b${page}` }]), 200, {
    "content-type": "application/json; charset=utf-8",
    ...(page < count
      ? { link: `<https://api.github.com/repos/o/r/branches?per_page=1&page=${page + 1}>; rel="next"` }
      : {}),
  });

/** The page a request asked for: its `page` query, or 1. */
const pageAsked = (url: string): number => Number(new URL(url).searchParams.get("page") ?? "1");

// W7. Plant: `Stream.retry` on `pages` in place of the wire (the pages before the limited one are asked again); the wait around
// `call` in GitHub.ts (the pages are not waited); the wait inside the wire, under the login (the check at build waits). Fix round 1
// of 2730: the check at build no longer waits.
describe("W7, where it waits", () => {
  it.effect.prop(
    "only the limited request is sent again: a page of a list, with the pages before it asked once each; a POST, with the same body; a route sent as nobody; and an installation's check at build, which does not wait and fails with the token route's RateLimited",
    { drawn: drawn16 },
    ({ drawn: draw }) =>
      Effect.gen(function* () {
        const now = draw.wait.now * 1000;
        const wait = 1 + ((draw.wait.wait - 1) % 899);
        const resend = (wait + 1) * 1000;
        const count = draw.wait.pages;
        const limited = 1 + ((draw.wait.page - 1) % count);
        const params = { owner: "o", repo: "r" } as const;

        // A list whose page `limited` is limited once, then answered.
        const listed = Stream.runCollect(GitHub.pages(ListBranches, { params, query: { per_page: 1 } }));
        let pageLimited = false;

        yield* TestClock.setTime(now);
        const live = yield* waitedLive(listed, { login: "ghp_login", longestWait: longestText(resend) }, (seen) => {
          const page = pageAsked(seen.url);

          if (page === limited && !pageLimited) {
            pageLimited = true;

            return reply("{}", 429, { "retry-after": String(wait) });
          }

          return branchPage(page, count);
        });

        let fakeLimited = false;
        const pagesAnswer = GitHubTest.pages(ListBranches, [
          [{ name: "b1" }],
          ...Array.from({ length: count - 1 }, (_, index) => [{ name: `b${index + 2}` }]),
        ]);

        yield* TestClock.setTime(now);
        const fake = yield* waitedFake(
          listed,
          [
            {
              route: ListBranches.route,
              reply: (request) => {
                const page = Number(request.query["page"] ?? 1);

                if (page === limited && !fakeLimited) {
                  fakeLimited = true;

                  return { status: 429, headers: { "retry-after": String(wait) }, body: "{}" };
                }

                return pagesAnswer.reply(request);
              },
            },
          ],
          longestText(resend),
        );

        const expectedPages = [
          ...Array.from({ length: limited }, (_, index) => index + 1),
          ...Array.from({ length: count - limited + 1 }, (_, index) => limited + index),
        ];

        for (const { name, run, page } of [
          { name: "live", run: live, page: (request: unknown) => pageAsked((request as Seen).url) },
          {
            name: "fake",
            run: fake,
            page: (request: unknown) => Number((request as GitHub.Request).query["page"] ?? 1),
          },
        ]) {
          const label = `pages, ${name}, page ${limited} of ${count}`;

          expect(Exit.isSuccess(run.exit), label).toBe(true);
          expect(
            Exit.isSuccess(run.exit) ? run.exit.value.flatMap((each) => each.map(({ name: branch }) => branch)) : [],
            `${label}: every page`,
          ).toStrictEqual(Array.from({ length: count }, (_, index) => `b${index + 1}`));
          expect(
            run.sent.map(({ request }) => page(request)),
            `${label}: the pages asked, in order`,
          ).toStrictEqual(expectedPages);
          expect(run.sent[limited]?.at, `${label}: the resend at the wake`).toBe(now + resend);
        }

        // A POST with a payload, and a route sent as nobody: each sent again as it was.
        const others: ReadonlyArray<{
          readonly name: string;
          readonly program: Effect.Effect<unknown, GitHub.GitHubError | GitHub.RateLimited, GitHub.GitHub>;
          readonly route: GitHub.RouteName;
          readonly answer: Limited;
        }> = [
          {
            name: "a POST",
            program: GitHub.call(CreateIssue, { params, payload: { title: draw.wait.marker, body: "b" } }),
            route: CreateIssue.route,
            answer: { name: "201", status: 201, headers: {}, body: "{}" },
          },
          {
            name: "a route sent as nobody",
            program: GitHub.call(Zen, {}),
            route: Zen.route,
            answer: {
              name: "200",
              status: 200,
              headers: { "content-type": "text/plain;charset=utf-8" },
              body: ZEN_TEXT,
            },
          },
        ];

        for (const each of others) {
          const steps = [retryAfter(wait), each.answer];

          yield* TestClock.setTime(now);
          const viaLive = yield* waitedLive(
            each.program,
            { login: "ghp_login", longestWait: longestText(resend) },
            stepAnswer(steps),
          );

          yield* TestClock.setTime(now);
          const viaFake = yield* waitedFake(each.program, [stepped(each.route, steps)], longestText(resend));

          for (const { name, run } of [
            { name: "live", run: viaLive },
            { name: "fake", run: viaFake },
          ]) {
            const label = `${each.name}, ${name}`;

            expect(Exit.isSuccess(run.exit), label).toBe(true);
            expect(
              run.sent.map(({ at }) => at - now),
              `${label}: sent, then sent again at the wake`,
            ).toStrictEqual([0, resend]);
            assert.deepStrictEqual(run.sent[1]?.request, run.sent[0]?.request, `${label}: the same request again`);
          }
        }

        // An installation whose check at build is limited: the Layer's own check does not wait (the wait is around each call's
        // send, above the login), so the Layer fails at once with the token route's RateLimited, though the longest wait fits it.
        const pair = keyAt(draw.login.key);

        yield* TestClock.setTime(now);
        const logged = yield* waitedLive(
          GitHub.call(GetRepo, { params }),
          { login: "", as: installation(draw.login, pair.privatePem), longestWait: longestText(resend) },
          () => reply("{}", 429, { "retry-after": String(wait) }),
        );

        const held = failure(logged.exit);

        expect(held?._tag, "the installation's check").toBe("RateLimited");
        expect(held?.operation, "the installation's check").toBe(
          "POST /app/installations/{installation_id}/access_tokens",
        );
        expect(
          logged.sent.map(({ at }) => at - now),
          "the installation's check: one ask, no wait",
        ).toStrictEqual([0]);
      }),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});

/** The token route's answer, made at the faked `Date`: a token GitHub says lasts an hour. */
const tokenAt = (token: string) =>
  reply(
    JSON.stringify({
      token,
      expires_at: new Date(Date.now() + 60 * MINUTE).toISOString(),
      repository_selection: "all",
    }),
    201,
  );

const TOKEN_ROUTE = "/access_tokens";

const drawn17 = Arbitrary.all({ login: drawn, wait: between(1, 120), age: between(50, 58) });

// W8, fix round 1 of 2730. Plant: the wait inside the wire, under the login (the resend carries the old token; the token ask's wait
// is in the token route's span, not the call's).
describe("W8, an installation's call waits above its login", () => {
  it.effect.prop(
    "a call whose token expires while it waits is sent again with a new token; a call whose token ask is limited waits once, in the call's own span, then asks again and succeeds",
    { drawn: drawn17 },
    ({ drawn: draw }) =>
      atStart(
        Effect.gen(function* () {
          const pair = keyAt(draw.login.key);
          const first = issuedToken(draw.login.appId, 0);
          const second = issuedToken(draw.login.appId, 1);
          const as = installation(draw.login, pair.privatePem);
          const read = GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } });
          const both = (millis: number) => moveTo(Date.now() - START + millis);

          // (a) The token is `age` minutes old when GitHub's primary limit says to wait 12 minutes: auth-app keeps a token 59
          // minutes, so the resend needs a new one.
          let asks = 0;
          let reads = 0;
          const reset = Math.floor(START / 1000) + (draw.age + 12) * 60;

          const expiring = yield* waitedLive(
            Effect.gen(function* () {
              yield* read;
              yield* bothTo(draw.age * MINUTE);

              return yield* read;
            }),
            { login: "", as, longestWait: "15 minutes" },
            (seen) => {
              if (seen.url.endsWith(TOKEN_ROUTE)) {
                asks += 1;

                return tokenAt(asks === 1 ? first : second);
              }

              reads += 1;

              return reads === 2
                ? reply("{}", 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) })
                : reply(JSON.stringify(REPO_ANSWER));
            },
            both,
          );

          const repoReads = expiring.sent
            .map(({ request }) => request as Seen)
            .filter((each) => !each.url.endsWith(TOKEN_ROUTE));

          expect(Exit.isSuccess(expiring.exit), "(a) the call succeeds").toBe(true);
          expect(asks, "(a) a new token was asked for").toBe(2);
          expect(
            repoReads.map((each) => each.headers.authorization),
            "(a) the resend carries the new token",
          ).toStrictEqual([`Bearer ${first}`, `Bearer ${first}`, `Bearer ${second}`]);

          // (b) An hour on, the cached token is gone, and the token ask the call needs is limited: one wait, in the call's span.
          yield* bothTo(0);
          let limited = false;
          let tokens = 0;

          const asked = yield* waitedLive(
            Effect.gen(function* () {
              yield* read;
              yield* bothTo(61 * MINUTE);

              return yield* read;
            }),
            { login: "", as, longestWait: "15 minutes" },
            (seen) => {
              if (seen.url.endsWith(TOKEN_ROUTE)) {
                if (tokens === 1 && !limited) {
                  limited = true;

                  return reply("{}", 429, { "retry-after": String(draw.wait) });
                }

                tokens += 1;

                return tokenAt(tokens === 1 ? first : second);
              }

              return reply(JSON.stringify(REPO_ANSWER));
            },
            both,
          );

          expect(Exit.isSuccess(asked.exit), "(b) the call succeeds").toBe(true);
          expect(
            asked.slept.filter((millis) => millis > 0),
            "(b) one wait, to one second past the retry-after",
          ).toStrictEqual([(draw.wait + 1) * 1000]);
          expect(
            asked.sent.map(({ request }) => ((request as Seen).url.endsWith(TOKEN_ROUTE) ? "ask" : "read")),
            "(b) the sends",
          ).toStrictEqual(["ask", "read", "ask", "ask", "read"]);

          const calls = asked.spans.filter((span) => span.name === "github.call");
          const waitsOf = (operation: string) =>
            calls
              .filter((span) => span.attributes.get("kalfa.github.operation") === operation)
              .map((span) => span.attributes.get("kalfa.github.waits"));

          expect(waitsOf(GetRepo.route), "(b) the second read's span holds the one wait").toStrictEqual([undefined, 1]);
          expect(
            waitsOf("POST /app/installations/{installation_id}/access_tokens").filter((each) => each !== undefined),
            "(b) no token ask's span holds a wait",
          ).toStrictEqual([]);
        }),
      ),
    { arbitrary: { seed: SEED, runs: 5 } },
  );
});

// ---- 3217: Login.Injected, a login that sends no Authorization header

/** Who a route kind goes as under `Injected`: nobody (a login or `none` route), the call's own token, or it dies unsent (`app`). */
type GoesAs =
  | { readonly _tag: "Nobody" }
  | { readonly _tag: "Own"; readonly token: string }
  | { readonly _tag: "Dies" };

const nobody: GoesAs = { _tag: "Nobody" };

/** (r) One route kind under `Injected`: what it calls, what the stand-in `fetch` answers, and who it goes as. */
interface RouteKind {
  readonly name: string;
  readonly program: Effect.Effect<unknown, GitHub.GitHubError | GitHub.RateLimited, GitHub.GitHub>;
  readonly answer: () => Response;
  readonly as: GoesAs;
  /** Sent through `GitHubTest.httpClient` too: the stand-in reads REST only. */
  readonly rest: boolean;
}

/**
 * (r) Every route kind under `Injected`, every run: a REST login read, a REST login write with a body, a GraphQL query and a
 * mutation, an `auth: "none"` route, a login route with each of `owns` as its own token, and an `auth: "app"` route.
 */
const routeKinds = (
  draw: { readonly owner: string; readonly repo: string; readonly marker: string },
  owns: ReadonlyArray<{ readonly name: string; readonly token: string }>,
): ReadonlyArray<RouteKind> => {
  const params = { owner: draw.owner, repo: draw.repo };
  const repo = () => reply(JSON.stringify(REPO_JSON));

  return [
    { name: "r: a REST login read", program: GitHub.call(GetRepo, { params }), answer: repo, as: nobody, rest: true },
    {
      name: "r: a REST login write with a body",
      program: GitHub.call(CreateIssue, { params, payload: { title: draw.marker } }),
      answer: () => reply("{}", 201),
      as: nobody,
      rest: true,
    },
    {
      name: "r: a GraphQL query",
      program: GitHub.call(ReadNode, { id: draw.marker }),
      answer: () => reply(JSON.stringify({ data: { node: { id: "42" } } })),
      as: nobody,
      rest: false,
    },
    {
      name: "r: a GraphQL mutation",
      program: GitHub.call(AddStar, { id: draw.marker }),
      answer: () => reply(JSON.stringify({ data: { addStar: null } })),
      as: nobody,
      rest: false,
    },
    {
      name: "r: an auth: none route",
      program: GitHub.call(Zen, {}),
      answer: () => reply(ZEN_TEXT, 200, { "content-type": "text/plain;charset=utf-8" }),
      as: nobody,
      rest: true,
    },
    ...owns.map((own): RouteKind => ({
      name: `r: a login route with its own token, ${own.name}`,
      program: GitHub.call(GetRepo, { params }, { token: Redacted.make(own.token) }),
      answer: repo,
      as: { _tag: "Own", token: own.token },
      rest: true,
    })),
    {
      name: "r: an auth: app route",
      program: GitHub.call(FindInstallation, { params }),
      answer: () => reply(JSON.stringify({ id: 1 })),
      as: { _tag: "Dies" },
      rest: true,
    },
  ];
};

/** The `authorization` header a route kind's request carries: `Bearer` and the call's own token, or none. */
const authorizationOf = (as: GoesAs): string | undefined => (as._tag === "Own" ? `Bearer ${as.token}` : undefined);

const drawnInjected = Arbitrary.all({ marker: word, other: word, length: between(0, 100000), owner: word, repo: word });

// H16. Plant: give `withInjected` a dummy token, `send(Auth.Token({ token: Redacted.make("injected") }))` (every login class of (r)
// and (h) shows `Bearer injected`); map a call's own `Token` to `None` under `Injected` ((t) red); send `Injected` to `withApp` by a
// cast (the build fails).
describe("H16, an Injected login sends no Authorization header", () => {
  it.effect.prop(
    "an Injected Layer builds sending nothing; every route kind but the app route sends one request, with no authorization header for a login or none route, REST and GraphQL, and Bearer <token> for a call's own good token; a call's own bad token fails as Undecodable input naming no part of it, unsent; the app route dies unsent; over GitHubTest.httpClient each REST request reads back as Auth.None, or Auth.Token with the call's own text",
    { drawn: drawnInjected },
    ({ drawn: draw }) =>
      Effect.gen(function* () {
        const injected = new GitHub.Login.Injected();
        const good = goodTokens(draw.marker, draw.length);
        const kinds = routeKinds(draw, good);

        const built = yield* through(Effect.void, { login: "", as: injected }, () => reply("{}"));

        expect(Exit.isSuccess(built.exit), "the build succeeds").toBe(true);
        expect(built.seen, "the build sends nothing").toEqual([]);

        for (const kind of kinds) {
          const run = yield* through(kind.program, { login: "", as: injected }, kind.answer);

          if (kind.as._tag === "Dies") {
            expect(Exit.isFailure(run.exit) && Cause.hasDies(run.exit.cause), `${kind.name}: dies`).toBe(true);
            expect(run.seen, `${kind.name}: nothing sent`).toEqual([]);
            continue;
          }

          expect(Exit.isSuccess(run.exit), `${kind.name}: succeeds`).toBe(true);
          expect(run.seen, `${kind.name}: one request`).toHaveLength(1);

          expect(run.seen[0]?.headers.authorization, `${kind.name}: who it goes as`).toBe(authorizationOf(kind.as));
        }

        // (b) A call's own token still reaches the `token68` check under `Injected`.
        for (const bad of badTokens(draw.marker)) {
          const run = yield* through(
            GitHub.call(
              GetRepo,
              { params: { owner: draw.owner, repo: draw.repo } },
              { token: Redacted.make(bad.token) },
            ),
            { login: "", as: injected },
            () => reply(JSON.stringify(REPO_JSON)),
          );
          const found = reasonHeld(run.exit);

          expect(found?.reason._tag, bad.name).toBe("Undecodable");

          if (found?.reason._tag === "Undecodable") {
            expect(found.reason.side, bad.name).toBe("input");
            expect(showsAny([found.reason.message, found.operation], tokenForms(bad.token)), bad.name).toEqual([]);
          }

          expect(run.seen, `${bad.name}: nothing sent`).toEqual([]);
        }

        // (h) The same REST calls over the package's own stand-in client, as a caller's test reads them.
        for (const kind of kinds.filter((each) => each.rest)) {
          const client = GitHubTest.httpClient([
            GitHubTest.answer(GetRepo, () => REPO_JSON),
            // The write's answer is read as nothing, so its body is not GitHub's issue: a plain 201.
            { route: CreateIssue.route, reply: () => ({ status: 201, headers: {}, body: "" }) },
            GitHubTest.answer(Zen, () => ZEN_TEXT),
          ]);
          const exit = yield* kind.program.pipe(
            Effect.provide(
              GitHubLive.layer({ login: injected, settings: liveSettings({}) }).pipe(Layer.provide(client.layer)),
            ),
            Effect.exit,
          );
          const sent = client.sent();
          const label = `h: ${kind.name}`;

          if (kind.as._tag === "Dies") {
            expect(Exit.isFailure(exit), `${label}: dies`).toBe(true);
            expect(sent, `${label}: nothing sent`).toEqual([]);
            continue;
          }

          expect(Exit.isSuccess(exit), `${label}: succeeds`).toBe(true);
          expect(sent, `${label}: one request`).toHaveLength(1);

          const auth = sent[0]?.auth;

          expect(
            auth === undefined
              ? undefined
              : GitHub.Auth.$match(auth, {
                  None: () => "nobody",
                  Token: ({ token }) => `token ${Redacted.value(token)}`,
                  Login: () => "the login",
                  App: () => "the App",
                }),
            `${label}: who it goes as`,
          ).toBe(kind.as._tag === "Own" ? `token ${kind.as.token}` : "nobody");
        }
      }),
    { arbitrary: { seed: SEED, runs: 60 } },
  );
});

/** The header the how-to's proxy reads to know whom a background job acts for: a stand-in for the proxy's own. */
const PERSON = "x-acting-for";

/**
 * The how-to's two layers (call-github-through-a-proxy.md), line for line. The page puts `FetchHttpClient.layer` under each;
 * `through` does it here, with the stand-in `fetch`.
 */
const howTo = (settings: Settings.Values) => {
  const login = new GitHub.Login.Injected();

  // Calls made while a person is signed in: the proxy adds that person's credential.
  const signedIn = GitHubLive.layer({ login, settings });

  // A background job that acts for one person: its own HTTP client names that person to the proxy.
  const actingFor = (person: string) =>
    GitHubLive.layer({ login, settings }).pipe(
      Layer.provide(
        Layer.effect(
          HttpClient.HttpClient,
          Effect.gen(function* () {
            const http = yield* HttpClient.HttpClient;

            return http.pipe(HttpClient.mapRequest(HttpClientRequest.setHeader(PERSON, person)));
          }),
        ),
      ),
    );

  return { signedIn, actingFor };
};

// H17. Plant: send GraphQL through a client the Layer makes for itself (`FetchHttpClient` inside `layer`) in place of the provided
// `http` (the GraphQL rows lose the person header); rebuild each REST request's headers from a fixed list after `preprocess` (the
// REST rows lose it).
describe("H17, the how-to's two layers", () => {
  it.effect.prop(
    "the signed-in layer sends no person header and no authorization on any route kind; the acting-for layer sends the drawn person, exactly, on every REST and GraphQL request, with no authorization on a login or none route; a call's own token goes as Bearer under both; the app route dies unsent under both",
    { drawn: drawnInjected },
    ({ drawn: draw }) =>
      Effect.gen(function* () {
        const own = goodTokens(draw.marker, draw.length).slice(0, 1);
        const kinds = routeKinds(draw, own);
        const layers = [
          { name: "signed in", layer: (settings: Settings.Values) => howTo(settings).signedIn, person: undefined },
          ...goodTokens(draw.other, draw.length).map((person) => ({
            name: `acting for ${person.name}`,
            layer: (settings: Settings.Values) => howTo(settings).actingFor(person.token),
            person: person.token,
          })),
        ];

        for (const each of layers) {
          for (const kind of kinds) {
            const run = yield* through(kind.program, { login: "", layer: each.layer }, kind.answer);
            const label = `${each.name}, ${kind.name}`;

            if (kind.as._tag === "Dies") {
              expect(Exit.isFailure(run.exit) && Cause.hasDies(run.exit.cause), `${label}: dies`).toBe(true);
              expect(run.seen, `${label}: nothing sent`).toEqual([]);
              continue;
            }

            expect(Exit.isSuccess(run.exit), `${label}: succeeds`).toBe(true);
            expect(run.seen, `${label}: one request`).toHaveLength(1);
            expect(run.seen[0]?.headers[PERSON], `${label}: the person header`).toBe(each.person);
            expect(run.seen[0]?.headers.authorization, `${label}: who it goes as`).toBe(authorizationOf(kind.as));
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 60 } },
  );
});
