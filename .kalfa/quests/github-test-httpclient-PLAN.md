# Plan: ticket 2889, `@kalfa/github/test` gets a public HttpClient stand-in

Ticket https://github.com/kamp-us/tea-fabrika/issues/2889, found on https://github.com/kamp-us/tea-fabrika/pull/2879.
Package `kalfa/github` (today's kalfa packages, not `next/`), then `fabrikalfa/`. Branch `fabrikalfa/github-test-httpclient`.
Checked against `origin/main` at `2f01934`, and PR 2879's branch `fabrikalfa/app-login-grants` at `cf8872d` (still a draft).
Installed: effect 4.1.3 (patched), @effect/vitest 4.1.3, vitest 5.1.2, @octokit/auth-app 8.3.1, @octokit/openapi-types 29.0.1,
Node 26.13.0. Stay out of `kalfa/codehost` (tickets 2888 and 2890 are working there).

```ts
// The whole idea, as a sketch. The stand-in sits where FetchHttpClient.layer goes, so the live client and auth-app really run.
const github = GitHubTest.httpClient(
  [GitHubTest.answer(GetRepo, () => ({ id: 1 })), tokenAnswer, appAnswer], // the same answers GitHubTest.layer takes
  { app: { appId: 4242, publicKey: spkiPem } }, // optional: every JWT must verify with this key and name this App
);
const live = GitHubLive.layer({
  login: new GitHub.Login.Installation({ appId: 4242, key, installationId: 7 }),
  settings,
}).pipe(Layer.provide(github.layer));
// GitHub.call(GetRepo, ...) over `live`: auth-app signs a JWT, the live client sends the token ask over HTTP,
// the stand-in reads it back into a GitHub.Request, checks the JWT, and the answer replies.
github.sent(); // every request it was sent, in order: route, path, params, query, body, auth (a Redacted token)
```

## The answer

Add `GitHubTest.httpClient(answers, options)` to `@kalfa/github/test`. It returns a `Layer<HttpClient>` and a log of what
was sent. It reads each HTTP request the live client sends back into the package's own `GitHub.Request`, finds the
answer for its route, and replies with the `GitHub.Reply` that answer gives. With `app` given, any JWT it sees must verify
with the App's public key and name the App's id, or it gets GitHub's 401 and the answer never runs. Then fabrikalfa's own
stand-in (`fabrikalfa/src/github-wire.test-support.ts`, `wire`) is deleted and its laws use this one.

Why fabrikalfa's stand-in should not just be moved over as it is:

- It reads the query with `Object.fromEntries(url.searchParams)`. The live client sends a list as `k[]=a&k[]=b`
  (`internal/wire.ts`, `queryPairs`), so the stand-in hands the answer `{ "k[]": "b" }`: the key is wrong and all but the
  last item are lost.
- It matches templates against `url.pathname` as it is. With a `github.api-url` that has a path, such as GitHub Enterprise
  Server's `https://<host>/api/v3`, no route matches.
- It picks the first answer in list order. `GET /user/repos` and `GET /user/{account_id}` both match `/user/repos`, and
  GitHub serves the concrete one.
- It hands every answer `auth: { _tag: "None" }`, so an answer cannot see who a request went as.
- An uncovered request answers 599. `GitHubTest.layer` dies instead, naming the route (its doc says why: a 404 or a
  made-up status lets a forgotten answer pass as a case). The two should agree.

## How others do it

- **Stub at the network edge, and keep a request log.** Mock Service Worker answers "on the network level", so "the
  entirety of your code runs" (MSW README, read this session). WireMock does the same for the JVM and keeps every request
  it got in a request journal. Octokit's own packages test against a stubbed `fetch`, the same layer. Our `HttpClient` is
  that edge: the live Layer takes it as its one requirement (`GitHubLive.ts`, `layer`). The WireMock and Octokit notes are
  from memory, not read this session.
- **Concrete paths before templated ones.** OpenAPI 3.1.0, Paths Object: "When matching URLs, concrete (non-templated)
  paths would be matched before their templated counterparts... In case of ambiguous matching, it's up to the tooling to
  decide." GitHub's description is OpenAPI, and the same section says a path "is appended to" the server URL, which is
  `github.api-url` here. Read this session from `OAI/OpenAPI-Specification`, `versions/3.1.0.md`, line 664.
- **Verify a JWT with what ships.** Effect 4.1.3 has `effect/crypto`: `KeyFormat.decodePublic(KeyFormat.pem(KeyFormat.spki),
  Signature.rsaPkcs1v15Sha256, text)` and `Signature.verify(publicKey, signature, data)`
  (`node_modules/effect/src/crypto/KeyFormat.ts:594`, `Signature.ts:484`). It runs on WebCrypto, so it works in Node
  and in workerd with no Node module. RS256 is RSASSA-PKCS1-v1_5 with SHA-256 (Signature.ts:245). The modulus length in
  the algorithm is only read when a key is made (`crypto/internal/key.ts:161`), so the 2048-bit test keys decode.
  `Schema.StringFromBase64Url` and `Schema.Uint8ArrayFromBase64Url` read the parts (`Schema.ts:10506`, `:10773`). Each is
  `@stability unstable`; `.kalfa/patterns/effect-crypto-through-services.md` says use them anyway.
- **Elm and OTP** have nothing to say about an HTTP stand-in. The OTP habit that carries over: a request nothing answers
  crashes loudly, it is not turned into a reply.

## The shape

In `kalfa/github/src/TestGitHub.ts`, beside `layer`:

```ts
/** The App whose JWTs this stand-in takes: its id, and the public half of its key as SPKI PEM text. */
export interface App {
  readonly appId: number;
  readonly publicKey: string;
}

/** What `httpClient` gives: the Layer that goes where `FetchHttpClient.layer` would, and what it was sent. */
export interface Client {
  readonly layer: Layer.Layer<HttpClient.HttpClient>;
  /** Every request it read, in order, refused ones included: a copy each time. */
  readonly sent: () => ReadonlyArray<GitHub.Request>;
}

export const httpClient: (
  answers: ReadonlyArray<Answer>,
  options?: {
    /** GitHub's address, as `github.api-url` says it. `https://api.github.com` when not given. */
    readonly apiUrl?: string;
    /** When given, every JWT must verify with this key and name this App, or GitHub's 401 comes back. */
    readonly app?: App;
  },
) => Client;
```

`Answer`, `answer`, `refuse` and `pages` do not change, so every caller of `GitHubTest.layer`, `kalfa/codehost` included,
is untouched.

In `kalfa/github/src/internal/wire.ts`, two pure helpers next to `fill` and `nextQuery`, so sending and reading share one
rule each:

```ts
/** The values of a path for a route template, or none when the path is not the template's. Each `{name}` takes one
 *  segment or part of one (`{base}...{head}`), read back with decodeURIComponent. */
export const match: (template: string, path: string) => Option.Option<Readonly<Record<string, string>>>;

/** How concrete a template is, compared with another that matched the same path: at the first segment where they
 *  differ, more literal text wins. 0 when they tie. */
export const compareConcrete: (a: string, b: string) => number;

/** A URL's query as a QueryRecord: `k[]` is the list under `k`, a bare key given twice is a list, given once a text.
 *  Lifted out of `nextQuery`, which then calls it. */
export const readQuery: (params: URLSearchParams) => QueryRecord;
```

How one HTTP request is read, in order. Each step that refuses stops there:

1. **The address.** The URL must have `apiUrl`'s origin and start with its path (trailing slash ignored). Otherwise the
   effect dies: `"the stand-in GitHub got a request for <origin><path>, outside <apiUrl>"`. No query, header or token
   goes in the message. A redirect an answer sends off GitHub lands here.
2. **The route.** The rest of the path is matched against every answer whose route has the request's method, with
   `match`. Several match: the most concrete by `compareConcrete` wins, and a tie goes to list order. None match: it dies,
   `"no answer covers <METHOD> <path>: declare one with GitHubTest.answer or GitHubTest.refuse"`, as `layer` does.
3. **The request.** `GitHub.Request` is built: `route` from the answer, `method`, `path` (without the api path), `params`
   from `match`, `query` from `readQuery`, `body` from `JSON.parse` of the body text when there is one (a body that is
   not JSON dies naming the route), `auth` is `Auth.Token({ token: Redacted.make(bearer) })` when `authorization` is
   `Bearer <text>`, else `Auth.None()`, and `accept` is the header when it is not the live default
   `application/vnd.github+json`. It goes into the log.
4. **The JWT.** Only when `app` was given and the bearer has exactly two dots (GitHub's tokens, `ghs_`, `ghp_` and
   `github_pat_`, have none). It must have a header that reads as JSON with `alg: "RS256"`, claims that read as JSON
   with `iss` whose text is the App id's text, and a signature that `Signature.verify` takes over `header.claims`.
   Anything else replies 401 with `{"message":"A JSON web token could not be decoded","documentation_url":"https://docs.github.com/rest"}`
   (the text the package's own login laws use, `Login.test-support.ts`, `unauthorized`), and the answer is not run.
5. **The reply.** `answer.reply(request)` is turned into a web `Response` (`null` body when the text is empty) and handed
   back with `HttpClientResponse.fromWeb`. An answer that throws dies with what it threw, as in `layer`.

The key is decoded once, when the Layer is built (`Layer.effect`). A key that does not decode dies there, naming the
option and not the text. `Signature.layerWebCrypto` and `SecureRandom.layerWebCrypto` are provided inside, so the Layer
needs nothing. That is the same exception the crypto pattern names for `Id.Generator.layer`: its callers need nothing,
and the `WebCrypto` reference still lets a law swap the platform object.

What the stand-in does not do, on purpose: it does not wait out rate limits (the live client above it does, with its own
rule) and it does not follow redirects (the live client does, with `github.redirects`). So a `refuse(op, { status: 429 })`
over the stand-in runs the live client's wait, which is what a caller wants to test.

## One value traced through

An installation login at Layer build, `appId` 4242, installation 678, narrowed to `hello-world`, default `apiUrl`.

1. `GitHubLive.layer` builds. `logIn` asks auth-app for the installation token. auth-app signs a JWT with `iss: 4242`
   and calls the package's `request`, which runs `GitHub.call(AccessToken, { params: { installation_id: 678 }, payload:
   { repositories: ["hello-world"] } })`.
2. The live `send` builds `POST https://api.github.com/app/installations/678/access_tokens` with `authorization: Bearer
   <jwt>` and body `{"repositories":["hello-world"]}`, and hands it to the `HttpClient`: the stand-in.
3. Address: origin `https://api.github.com`, api path empty, so the path is `/app/installations/678/access_tokens`.
4. Route: one answer, `POST /app/installations/{installation_id}/access_tokens`, matches with `{ installation_id: "678" }`.
5. Request: query `{}`, body `{ repositories: ["hello-world"] }`, auth `Token(<redacted jwt>)`. Logged.
6. JWT: two dots. Header `{ alg: "RS256", typ: "JWT" }`, claims `iss` 4242, whose text is `"4242"`. `Signature.verify`
   says true. Passes.
7. The answer replies 201 with `{ token: "ghs_x", expires_at: ... }`. The live client reads it, auth-app keeps the
   token, and the Layer is built.

With a key of another App in step 1, step 6 replies 401, the live client reads a `ClientError` 401, and the Layer fails with
`GitHubError { operation: "POST /app/installations/{installation_id}/access_tokens", reason: LoginFailed { login:
"installation", cause: ClientError { status: 401 } } }`. The log still holds that request.

## Laws

New laws are `N1` to `N9` in `kalfa/github/src/TestHttpClient.test.ts` and `TestGitHub.types.test.ts`, and `W8` in
`Login.integration.test.ts`. The ids are free in this package (checked: A, C, F, G, H, I, L, P, R, S, T, V, W are taken; no N).
Every runtime law draws its inputs, applies every class the generators list to each draw, and uses a fixed seed.

| Law | Kind                           | Says                                                                                                                                                                                                                                                                  | Plant (wrong rule in product code that turns it red)                                                                                                                                |
| --- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N1  | test, generated                | For every drawn route and input, `GitHub.call` and `GitHub.pages` over `GitHubLive.layer(Token)` + `httpClient([a])` give the same success or failure as over `GitHubTest.layer([a])`, and hand `a` the same params, payload and query, each query value as its text. | Read the query with `Object.fromEntries` (q2, q3); match before `decodeURIComponent` (s); drop the body when it is `null` or `{}` (b); turn a 204's empty text into `""` body (r3). |
| N2  | test, generated                | Of two answers that both match a path, the more concrete wins in either list order; a tie goes to list order.                                                                                                                                                         | First match in list order (o1, o2); compare whole segments only, so `{base}...{head}` ties with `{basehead}` (o2).                                                                  |
| N3  | test, generated                | With an `apiUrl` that has a port and a path, requests match on the path after it; a request to another origin, or to the same origin outside the path, dies naming its origin and path, and no answer runs.                                                           | Match on `url.pathname` (p2); check only the origin (p3); check only that the path starts with the api path text, so `/api/v30/...` passes (p4).                                    |
| N4  | test                           | A request no answer covers dies with the method and the path, at a plain call and at an installation login's Layer build; nothing is replied. The message holds no token.                                                                                             | Reply 404 or 599 to it; put the request's headers in the message.                                                                                                                   |
| N5  | test, generated                | `auth` is `Token` with exactly the bearer text when `authorization: Bearer` was sent, and `None` when none was; `sent()` lists every matched request in order, JWT-refused ones included, and changing the array it gave does not change the next.                    | Always `None` (a1); log only answered requests (j1); give the live array (copy check).                                                                                              |
| N6  | test, generated                | With `app` given: an App login and an installation login build, and every JWT in `sent()` verifies. Each bad JWT class gets the 401 body, the answer is not run, and the login fails with `LoginFailed { cause: ClientError 401 }`.                                   | Skip the signature check (j1, j5); check the signature but not `iss` (j2); trust the header's `alg` (j3, j4); compare `iss` as a number, so `"4242"` from a client is refused (j7). |
| N7  | test, generated                | Without `app`, every JWT reaches the answer. With `app`, a bearer with no dots (an installation token, a per-call token) reaches the answer unchecked.                                                                                                                | Refuse every non-JWT bearer when `app` is given (a2); check JWTs even without `app`.                                                                                                |
| N8  | test, generated                | No die message, reply the stand-in writes, span or log line of a run holds a 16-character window of the key, a JWT or a bearer token.                                                                                                                                 | Name the bearer in the uncovered-request message; echo the JWT in the 401 body.                                                                                                     |
| N9  | type                           | `httpClient` gives `Client`, whose `layer` is `Layer<HttpClient.HttpClient, never, never>`; `app.appId` takes only a number; `answers` takes only `Answer`.                                                                                                           | Leave `Signature` as a requirement of the Layer; type `appId` as `number \| string`.                                                                                                |
| W8  | integration (workerd, CI only) | In real workerd, `GitHubLive.layer` over `httpClient` with `app` logs in as an installation with a PKCS#8 key the test sent; a key of another App fails with `LoginFailed` 401.                                                                                       | Verify with `node:crypto` in `TestGitHub.ts` (the Worker fails to load without Node compatibility).                                                                                 |

Why W8 needs a real host: the claim is "imports nothing of Node's and verifies with WebCrypto in workerd". The Node run of
N6 cannot show that, and a stand-in for workerd would be the thing under test. It joins W1 and W2's existing Worker and
deploy (`login-worker.test-support.ts`), as one more route, so it costs no new setup.

The fabrikalfa slice adds no law. Its proof is that its existing laws stay green with the swap: G1 to G7 in
`fabrikalfa/src/Grant.test.ts` and W1 to W3 in `fabrikalfa/src/grant.integration.test.ts` (on PR 2879's branch). G7
already checks every JWT GitHub saw against the key's public half.

## Generators

In `kalfa/github/src/TestHttpClient.test-support.ts`. It reuses `between`, `word` and `textVariants` from
`GitHub.test-support.ts`, the routes in `GitHub.test-support.ts` and `TestGitHub.test-support.ts`, `fakeList` and
`pageLists` from `Pages.test-support.ts`, and the key pool, `issuedToken` and `tokenOk` from `Login.test-support.ts`.

- **(s) path values:** every good variant `textVariants` makes: a `/`, a `%`, `?`, `#`, a space, non-ASCII text, a
  `{repo}` text, a value with `...`. Each reaches the decode in `match`.
- **(q) query values:** (q1) a text, a number, a boolean; (q2) a one-item list, sent as `k[]=a` alone; (q3) a list of two
  or more, numbers included; (q4) an empty list, which the live client does not send, so the answer sees no key on both
  sides of N1.
- **(b) payloads:** none; a nested object; each of `null`, `0`, `false`, `""`, `[]`, `{}` as a value; a text with
  non-ASCII.
- **(r) replies:** (r1) `answer` 200; (r2) `answer` with a status option (201, 202); (r3) a bodiless 204 and a
  `bodiless` route's 204-or-200; (r4) a text route (`GET /zen`); (r5) `refuse` 4xx with each mix of
  `message`, `documentation_url` and `errors`; (r6) `refuse` 429, with `longestWait: "0 seconds"` on both sides, so it
  is `RateLimited`; (r7) `pages` of one to three pages, read with `GitHub.pages`.
- **(o) overlapping answers:** (o1) `GET /user/repos` and `GET /user/{account_id}` with the path `/user/repos`; (o2)
  `GET /repos/{owner}/{repo}/compare/{base}...{head}` and `.../compare/{basehead}` with `a...b`; (o3) two answers for the
  same route text, a tie. Each in both list orders. Every pair passes the method and address checks, so it reaches the
  ranking.
- **(p) addresses:** (p1) the default; (p2) `https://<word>.example:8443/api/v3`, a port and a path; (p3) a request to
  another origin, as an answer's off-site redirect makes; (p4) the same origin and a path that starts with the api path's
  text but not at a segment (`/api/v30/...`). p3 and p4 pass nothing before the address check, which is the first.
- **(a) who a request goes as:** (a1) a plain token login; (a2) an installation login, whose calls carry `ghs_` tokens;
  (a3) an App login; (a4) a per-call token; (a5) an `auth: "none"` route.
- **(j) JWTs**, each one well formed up to the check it aims at: (j1) signed by another pool key, right `iss` and `alg`:
  reaches the signature check; (j2) signed by the right key with another App id: passes the signature, reaches the `iss`
  check; (j3) `alg: "none"` with an empty signature; (j4) `alg: "HS256"`; (j5) the right JWT with one signature byte
  flipped; (j6) a claims part that is not base64url JSON; (j7) the right JWT whose `iss` is the id as text. j1 to j6 are
  made by the law from a good JWT the real auth-app signed, by re-signing or editing one part with `node:crypto` in the
  test (never in the product).
- **(k) keys:** the three-key pool `Login.test-support.ts` already makes, plus one public key PEM that does not decode,
  for the build-time death in N6.

## Files

| File                                              | Change                                                                                                         | Product lines expected     |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `kalfa/github/src/TestGitHub.ts`                  | `App`, `Client`, `httpClient`: address, match, request, JWT check, reply                                       | about 150                  |
| `kalfa/github/src/internal/wire.ts`               | `match`, `compareConcrete`, `readQuery`; `nextQuery` calls `readQuery`                                         | about 60 added, 15 removed |
| `kalfa/github/src/TestHttpClient.test.ts`         | new: N1 to N8                                                                                                  | 0 (about 550 test lines)   |
| `kalfa/github/src/TestHttpClient.test-support.ts` | new: the generators above                                                                                      | 0 (about 180)              |
| `kalfa/github/src/TestGitHub.types.test.ts`       | N9                                                                                                             | 0 (about 30)               |
| `kalfa/github/src/login-worker.test-support.ts`   | a `/live` route for W8: `GitHubLive.layer` over `httpClient`                                                   | 0 (about 40)               |
| `kalfa/github/src/Login.integration.test.ts`      | W8                                                                                                             | 0 (about 50)               |
| `kalfa/github/README.md`                          | "Test a caller below the login": `httpClient`, its options, what it reads, what it does not do                 | 0 (about 35 prose lines)   |
| `.oxlintrc.json`                                  | a `max-lines` entry for `TestHttpClient.test.ts` only if it passes the default, as the other test files have   | 0                          |
| `fabrikalfa/src/github-wire.test-support.ts`      | delete `fill`, `wire` and `Seen`; keep fabrikalfa's own answers and constants                                  | about 100 removed          |
| `fabrikalfa/src/laws.test-support.ts`             | `GitHubTest.httpClient(world.answers, { app })`; map `sent()` to its own `Seen`                                | 0 (about 20 changed)       |
| `fabrikalfa/src/grant-worker.test-support.ts`     | the same, and `/seen` writes the token with `Redacted.value`, since a `Redacted` turns to `<redacted>` in JSON | 0 (about 15 changed)       |

## Size

1. **kalfa/github: the stand-in, its laws, W8 and the README.** Lands whole on main on its own: nothing else changes and
   no caller has to move. About 210 product lines, about 900 test lines, about 4 agent hours.
2. **fabrikalfa: the swap.** Needs PR 2879's files on main. About 100 lines removed and 35 changed, all test support. About
   1 agent hour.

## Glossary

No new term. `.kalfa/glossary/GLOSSARY-MAP.md` lines 92-95: "GitHub is not a context", and `@kalfa/github` speaks
GitHub's words. The README is where `httpClient` is described, beside `layer`. The word "stand-in" is `kalfa/quality`'s
plain word for a test's replacement part; `httpClient` is a Stub in that glossary's sense (a platform object that
answers what it was given) with a request log.

## Calls I made

- **Name: `httpClient`.** It says which slot it fills, where `FetchHttpClient.layer` goes. Not `server` (nothing
  listens) and not `wire` (the package's internal name for the service under the login). 85% sure.
- **An uncovered request dies,** as `layer` does, not 599 as fabrikalfa's does. One rule for both fakes, and the doc's
  reason holds. 90% sure.
- **No time check on JWTs.** auth-app signs with `Date`; a law under `TestClock` reads Effect's `Clock`, which starts
  at 0. Judging `iat` and `exp` on the Clock would refuse every JWT in such a law, and fabrikalfa's laws run under
  `TestClock`. Clock skew already has its own laws on the `Wire` fake (`Login.test-support.ts`, `github.offset`). 85% sure.
- **No "this route needs a JWT" check.** The stand-in would need each answer's `auth`, and `Answer` has only the route
  text and the reply. Hand-written answers (fabrikalfa's) carry no `auth`. A law can still read `sent()`. 75% sure; the
  doubt is that this is half of what GitHub checks. It would be a field on `Answer`, added later with no data lost.
- **The crypto layers are provided inside** the stand-in, so its Layer needs nothing. The crypto pattern names the same
  exception for `Id.Generator.layer`. 80% sure.
- **The package's own login laws stay on the `Wire` fake.** They need delays, dropped answers and GitHub's clock per
  request, which the HTTP layer would only add noise to. The ticket asks for the export and fabrikalfa's swap, not a
  move. 85% sure.
- **Order with PR 2879** (a lead call): land slice 1 first. Whichever of PR 2879 and this branch lands second does the swap.
  If 2879 is still open when slice 1 is green, 2879's lane swaps before it merges and never lands its own `wire`. If
  2879 lands first, slice 2 rides on this branch. 80% sure.

## What ran

Reading only: the ticket, PR 2879's branch, the package's source and laws, the lockfile, the installed `effect` source,
`@octokit/openapi-types` 29.0.1's paths (to find overlapping templates: two pairs, o1 and o2), and the OpenAPI 3.1.0
text and MSW's README, fetched this session. No code, test or install ran.

## What this cannot tell us

- The 401 text for a bad JWT is the text the package's laws already use. It was not checked against the real GitHub this
  session.
- GitHub also takes an App's client id as `iss`. The stand-in takes the App id only, as auth-app 8.3.1 signs with it.
- Matching splits `{base}...{head}` at the first `...`, so a base that itself holds `...` reads wrong. GitHub's own
  router has the same problem with that path.
- `accept` equal to the live default is read back as absent, so a route that declares exactly the default looks like one
  that declared nothing.
- W8 runs only in CI.

## Findings

None outside the ticket. Checked: `GitHubTest.pages` writes its `link` header under `https://api.github.com` whatever the
`apiUrl`, which is harmless because `GitHub.pages` reads only the link's query and sends on the route's own path
(README, "The next page"). `kalfa/codehost` builds no `HttpClient` stand-in of its own (`rg "HttpClient\.make\("` finds
only `kalfa/program`), so nothing there needs this yet.

## Open questions

None for the owner. Every choice above picks how the code does what the ticket and the package's README already say.
