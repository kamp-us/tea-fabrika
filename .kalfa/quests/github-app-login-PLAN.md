Approved by the lead agent

# Plan: ticket 2661, `@kalfa/github` logs in as the App and as an installation with `@octokit/auth-app`

Ticket https://github.com/kamp-us/tea-fabrika/issues/2661, part of job 1's map
https://github.com/kamp-us/tea-fabrika/issues/2659 (and its settled comment
https://github.com/kamp-us/tea-fabrika/issues/2659#issuecomment-7267715146). Branch
`fabrikalfa/2661-github-app-login`. Version: `kalfa/` (neither `next/` nor today's version). Only `kalfa/github` changes,
plus one catalog line in `pnpm-workspace.yaml` and the lockfile that `pnpm install` writes.

**Said plainly first.** Today the client knows one login, a plain token. This adds two: the App itself, and one
installation of the App, maybe narrowed to some repositories and permissions. `@octokit/auth-app` does the hard parts
(the JWT, the token, its cache and refresh), as decision 0103 says. Every request auth-app makes goes through our own
client, so it gets our redirect rules, our headers, our spans and our test fake. A wrong key or App id stops the start
with `LoginFailed`.

**The one doubt above 20% (a call at 70%).** In Node, auth-app quietly turns a PKCS#1 key into PKCS#8, and in a Worker
it refuses one (the spike, and `universal-github-app-jwt` 2.2.2's `lib/crypto-node.js` beside `lib/crypto-native.js`).
This plan adds no format check of its own: the owner bar says each tool's defaults and no new guards, and in the Worker
a PKCS#1 key still stops the start with `LoginFailed`, which law W2 pins. The cost: a PKCS#1 key works in a Node test and
fails in the Worker. The other way is a one-line PKCS#8 check in `Login`, so both runtimes refuse it the same way. If the
lead wants that, it is one check and one more class in L6.

```ts
// A sketch of the whole idea. Names are the plan's; the builder may move lines, not change the shape.
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";

// The App: its id (not secret, from the app's settings) and its key (from Secrets, behind the app's guard).
const app = new GitHub.Login.App({ appId: 123456, key: Redacted.make(pkcs8Pem) });

// One installation, narrowed. Leave `repositories` or `permissions` out, and it is not sent.
const bot = new GitHub.Login.Installation({
  appId: 123456,
  key: Redacted.make(pkcs8Pem),
  installationId: 678,
  repositories: ["hello-world"],
  permissions: { issues: "write", contents: "write" },
});

// The Layer checks the login when it is built: GET /app for the App, a token ask for an installation.
const live: Layer.Layer<GitHub.GitHub, GitHub.GitHubError | GitHub.RateLimited, HttpClient> =
  GitHubLive.layer({ login: bot, settings });

// A route that only the App may call says so. Every other route goes as the login.
const FindInstallation = GitHub.route("GET /repos/{owner}/{repo}/installation", {
  auth: "app",
  success: Schema.Struct({ id: Schema.Int }),
});
```

## How others do it

- **Octokit's own way.** `@octokit/auth-app` 8.3.1 (`dist-src/index.js`, `auth.js`, `get-installation-authentication.js`,
  `cache.js`, read for this plan) is GitHub's own JavaScript login for Apps. `auth({ type: "app" })` signs a JWT
  (`iat` now minus 30 s, `exp` 10 minutes later, through `universal-github-app-jwt`). `auth({ type: "installation",
  installationId, repositoryNames, permissions })` signs a JWT, sends `POST /app/installations/{installation_id}/access_tokens`
  through the `request` option, and keeps the token 59 minutes in a `toad-cache` LRU. Two asks at once share one
  request (`pendingPromises`). Octokit's own clients plug it in as `authStrategy`; we plug it in through its `request`
  option, so its one request is ours.
- **GitHub's docs** ("Authenticating as a GitHub App", "Generating an installation access token for a GitHub App"): the
  App's JWT goes in `Authorization: Bearer <jwt>` for `/app` routes; an installation token is asked with that JWT and
  lasts one hour; `repositories` and `permissions` in the body narrow it.
- **The spike** (https://github.com/kamp-us/tea-fabrika/issues/2660#issuecomment-7267527691, code on
  `spike/2660-auth-app-worker`): auth-app runs in workerd with no `nodejs_compat`, its bundle picks the WebCrypto build,
  and in a Worker it takes PKCS#8 only.
- **Elm and OTP.** Elm keeps a credential out of the program's model and in the effect manager that sends; OTP keeps it
  in one process that owns the connection. Both say the same thing here: the token lives in the one place that sends
  (auth-app's cache under our `send`), never in a caller's state.
- **Effect.** A Promise library is reached at an edge with `Effect.tryPromise`, and a callback that must run an Effect
  uses the context it was built in (`Effect.context` and `Effect.runPromiseExitWith`, effect 4.1.3's `Effect.ts`). The
  repo already marks such lines with an edge comment: `kalfa/secrets/src/Signer.ts:165` ("WebCrypto answers only with a
  Promise").

## What is settled, and what it decides here

Searched `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "auth-app", "installation",
"JWT", "LoginFailed", "workerd", "Miniflare", "local dev", and read the hits; and issue
https://github.com/kamp-us/tea-fabrika/issues/1753's rulings.

| Settled                                                               | Where                                                                            | What it decides here                                                                     |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Log in with `@octokit/auth-app`; the key is a value handed in         | decision 0103                                                                    | No JWT code of ours; `Login` takes `Redacted<string>`; no Secrets import                 |
| The client speaks GitHub's words, has no glossary                     | decision 0050, `.kalfa/glossary/GLOSSARY-MAP.md` line 93                         | App, installation, JWT, installation token are GitHub's words; no glossary entry         |
| Four logins, `LoginFailed { login, cause }` in `GitHubError`'s reason | 1753, ruling 4 and the error sketch                                              | `LoginFailed` joins the reason union; `login` is `"app" \| "installation"` today         |
| An App or installation login is checked when the Layer is built       | 1753, ruling 12                                                                  | The Layer fails at build; a plain token is still not checked, so its Layer keeps `never` |
| The client refreshes its own installation token                       | 1753, ruling 5, amended by 0103                                                  | auth-app's cache does it; the client keeps no token                                      |
| A narrowed token's left-out parts are not sent                        | 1954 (amended 2026-11-30)                                                        | Absent stays absent; an empty list or record cannot be built                             |
| A cause is `Schema.Defect()` only                                     | `kalfa/quality` lint `fabrika/hidden-cause`                                      | `LoginFailed.cause` is a Defect                                                          |
| A wrapper sets its inner failure as `cause`                           | `kalfa/quality` lint `fabrika/inner-cause`                                       | `LoginFailed` uses `cause`, not `reason`; only `GitHubError` is allowed otherwise        |
| Promises and run calls only at a marked edge                          | `kalfa/quality` lint `fabrika/no-promises`, `fabrika/no-effect-run-outside-edge` | Two edge comments, both in `internal/login.ts`                                           |
| Cloudflare is reached through Alchemy                                 | decision 0018 (next/), followed by `kalfa/transport`                             | The workerd law runs through Alchemy's local dev                                         |
| Laws watch calls with a recorder                                      | `.kalfa/patterns/a-law-watches-calls-with-a-recorder.md`                         | The laws record what the fake was sent                                                   |

**Is this a setting?** The App id and the installation id are the app's values (2667 writes the App id into the app's
settings), not `@kalfa/github`'s: one program may log in as more than one installation. So no new `github.*` setting.
Narrowing is per Layer, chosen by the caller (2662 builds one Layer per grant), so it is not a setting either.

## Calls taken

1. **auth-app's one request goes through our client** (85%). auth-app takes a `request` option and calls it once, as
   `request("POST /app/installations/{installation_id}/access_tokens", payload)` (read in 8.3.1). We hand it a small
   function that sends that route with `GitHub.call` through our own `send`, as the App. So the token ask gets our
   redirect rules, headers, `Unavailable` mapping and a `github.call` span, and a test fake answers it. Not chosen:
   auth-app's default `@octokit/request` over global `fetch`, which skips all of that and no fake of ours could answer.
   Cost: one cast to auth-app's `request` type, with a SAFETY comment that names what 8.3.1 calls.
2. **The JWT on that request is signed by us asking auth-app again** (80%). auth-app puts `bearer <jwt>` in the
   payload's headers; we ignore it and send the route `auth: "app"`, which asks `auth({ type: "app" })`. One path for
   "how an App route is sent", and no header text to parse. Cost: one extra RSA signature per token, once an hour.
3. **A Token login on an `auth: "app"` route dies, naming the route, before anything is sent** (75%). It is a wiring
   mistake in the code (a plain token cannot sign as the App), as `prepare` already dies for a token on an
   `auth: "none"` route. A typed failure would ask every caller to handle a case no correct program hits.
4. **An `auth: "app"` route takes no per-call token** (80%), like `auth: "none"`: the route is sent as the App, so a
   token in its place is a mistake. The types refuse it, and `prepare` dies on a cast past them.
5. **`LoginFailed` sits in `GitHubError.reason`, and holds what failed as its `cause`** (80%). At build,
   `GitHubError.operation` is the route the check sent (`GET /app`, or the token route); at a call that had to refresh,
   it is the caller's route. `cause` is `KeyRefused` (auth-app could not sign) or the token route's own
   `ClientError | ServerError | Unavailable | Undecodable`. `RateLimited` passes through as it is: it is no login
   failure.
6. **The App id is a number** (85%). GitHub also takes the App's client id as `iss`, and auth-app takes either; job 1
   records the App id (map, ruling 3), so only that is taken. A client id joins later as its own field.
7. **`Login.App` and `Login.Installation` are `Schema.TaggedClass`es** (80%), so a bad id, an empty repository list, an
   empty permission set or an unknown permission cannot be built. `Token` stays a `Data.TaggedClass` (no change). A
   Login is never encoded, so `Schema.Redacted` on `key` is never written out.
8. **`Permissions` is a Schema of every key of GitHub's `app-permissions`** (80%), each with the levels the description
   gives (50 keys in `@octokit/openapi-types` 29.0.1). A type law pins it to the description both ways, so a bump that
   adds a permission goes red. It is the token route's payload Schema too, so `call`'s strict encoding passes it.
9. **The workerd law runs through Alchemy's local dev** (75%), as `kalfa/transport/src/cloudflare/PlatformLaws.integration.test.ts`
   does. Not chosen: `@cloudflare/vitest-pool-workers` 0.23.0 (its peer is `vitest ^4.1`, and the catalog has vitest
   5.1.2), and raw Miniflare (catalog 4.20260730.0, but it runs no bundler, so it needs a hand esbuild step; only
   today's frozen code uses it). The doubt: Alchemy's bundle must pick `universal-github-app-jwt`'s WebCrypto build.
   If it picks the Node one, W1 goes red and the fix is a `pnpm patch` of Alchemy with an upstream issue the same day.
10. **Ids only from names** (80%). `repositories` takes names, GitHub's body key. `repository_ids` is off job 1's path.

## The shape

### `src/Login.ts`

```ts
// A sketch. GitHub's words; the docs follow the package's doc-comment pattern.
export class Token extends Data.TaggedClass("Token")<{
  readonly token: Redacted.Redacted<string>;
}> {} // unchanged

const Id = Schema.Int.check(Schema.isGreaterThan(0));

/** Every permission an installation token may be narrowed to, with the levels GitHub's description gives each. */
export const Permissions = Schema.Struct({
  actions: Schema.optionalKey(Schema.Literals(["read", "write"])),
  administration: Schema.optionalKey(Schema.Literals(["read", "write"])),
  // ... all 50 keys of components["schemas"]["app-permissions"], in the description's order
  repository_projects: Schema.optionalKey(Schema.Literals(["read", "write", "admin"])),
  workflows: Schema.optionalKey(Schema.Literal("write")),
  organization_events: Schema.optionalKey(Schema.Literal("read")),
});

/** The App itself: its JWT. */
export class App extends Schema.TaggedClass<App, { readonly brand: unique symbol }>()("App", {
  appId: Id,
  key: Schema.Redacted(Schema.String), // PKCS#8 PEM text, as the spike found a Worker needs
}) {}

/** One installation of the App: an installation token, narrowed when asked. */
export class Installation extends Schema.TaggedClass<
  Installation,
  { readonly brand: unique symbol }
>()("Installation", {
  appId: Id,
  key: Schema.Redacted(Schema.String),
  installationId: Id,
  repositories: Schema.optionalKey(Schema.NonEmptyArray(Schema.String)),
  permissions: Schema.optionalKey(Permissions.check(/* at least one key */)),
}) {}

export type Login = Token | App | Installation;
```

### `src/GitHub.ts`

```ts
// Route level: who a route is sent as. "app" is new.
//   route("GET /app", { auth: "app" })      Check.Settings.auth becomes "none" | "app"
//   every `"login" | "none"` in AnyRoute, Input, Success, Services, Pageable becomes `"login" | "none" | "app"`
//   CallOptions: a route that may be "none" or "app" takes `{ token?: never }`

// Request level: Auth gains one case.
export type Auth = Data.TaggedEnum<{
  Login: Record<never, never>;   // the service's login
  App: Record<never, never>;     // new: the App's JWT, for a route declared auth: "app"
  None: Record<never, never>;
  Token: { readonly token: Redacted.Redacted<string> };
}>;

/** auth-app could not sign with the key: its text says why and holds no part of the key. */
export class KeyRefused extends Schema.TaggedError<KeyRefused, { readonly brand: unique symbol }>()("KeyRefused", {
  message: Schema.String,
}) {}

/** The App or installation login failed: at the start, or when a token had to be asked again. */
export class LoginFailed extends Schema.TaggedError<LoginFailed, { readonly brand: unique symbol }>()("LoginFailed", {
  login: Schema.Literals(["app", "installation"]),
  // KeyRefused, or the token route's ClientError | ServerError | Unavailable | Undecodable (an Undecodable answer
  // without its SchemaError, which would quote the token)
  cause: Schema.Defect(),
}) {}

export class GitHubError /* ... */ ({
  operation: Schema.String,
  reason: Schema.Union([ClientError, ServerError, Unavailable, Undecodable, LoginFailed]),
}) {}
```

### `src/internal/login.ts` (new, not exported)

```ts
// A sketch. What a login-aware service hands the wire: only a token or nobody.
export type Sent = Omit<GitHub.Request, "auth"> & { readonly auth: GitHub.Auth.Token | GitHub.Auth.None };
export type Sender = (request: Sent) => Effect.Effect<GitHub.Reply, GitHub.GitHubError | GitHub.RateLimited>;

// The token route, declared once, sent as the App.
const AccessToken = GitHub.route("POST /app/installations/{installation_id}/access_tokens", {
  auth: "app",
  payload: Schema.Struct({
    repositories: Schema.optionalKey(Schema.Array(Schema.String)),
    permissions: Schema.optionalKey(Login.Permissions),
  }),
  success: Schema.Struct({
    token: Schema.String,
    expires_at: Schema.String,
    permissions: Schema.optionalKey(Login.Permissions),
    repository_selection: Schema.optionalKey(Schema.Literals(["all", "selected"])),
    repositories: Schema.optionalKey(Schema.Array(Schema.Struct({ id: Schema.Int, name: Schema.String }))),
    single_file: Schema.optionalKey(Schema.String),
  }),
});
const AppItself = GitHub.route("GET /app", { auth: "app" });

/**
 * The `send` of a service logged in as `login`, over a sender that only carries a token or nobody. For an App or an
 * installation it checks the login first (ruling 12), so it fails when the login does.
 */
export const logIn: (
  login: Login.Login,
  sender: Sender,
) => Effect.Effect<GitHub.GitHub["Service"]["send"], GitHub.GitHubError | GitHub.RateLimited>;
//   Token:        Login -> Token(login.token); App -> die naming the route; Token, None -> as they are
//   App:          Login, App -> Token(jwt from auth({ type: "app" }))
//   Installation: Login -> Token(auth({ type: "installation", installationId, repositoryNames, permissions }).token)
//                 App   -> Token(jwt)
// auth-app is made once per call of logIn: createAppAuth({ appId, privateKey, installationId, request: adapter }).
// `adapter` runs `GitHub.call(AccessToken, ...)` provided with this same send, through Effect.runPromiseExitWith
// (the context logIn was run in), and rejects with the Exit's failure, which the auth-app call reads back.
```

### `src/GitHubLive.ts`

```ts
// The body of today's layer becomes the wire `Sender`: it reads only Token and None. Then:
export const layer = <L extends Login.Login>(options: {
  readonly login: L;
  readonly settings: Settings.Values;
}): Layer.Layer<GitHub.GitHub, L extends Login.Token ? never : GitHub.GitHubError | GitHub.RateLimited, HttpClient.HttpClient>
```

A test gets the same `logIn` over `GitHubTest.layer`'s `send` (the fake), with a recorder around it. That is how "a
test logs in against `@kalfa/github/test`" in Node and in workerd: the fake answers `GET /app` and the token route, and
no socket opens.

## One value traced through

An installation login, narrowed, then one plain call.

1. The app builds `GitHubLive.layer({ login: new Login.Installation({ appId: 123, key, installationId: 678,
   repositories: ["hello-world"], permissions: { issues: "write" } }), settings })`.
2. At build, `logIn` makes `createAppAuth({ appId: 123, privateKey: <key text>, installationId: 678, request: adapter })`
   inside `Effect.try` (a bad option throws there, read as `KeyRefused`).
3. `logIn` asks `auth({ type: "installation", installationId: 678, repositoryNames: ["hello-world"], permissions:
   { issues: "write" } })` through `Effect.tryPromise` (edge comment). auth-app signs JWT 1 and calls `adapter`.
4. `adapter` ignores JWT 1 and runs `GitHub.call(AccessToken, { params: { installation_id: 678 }, payload: {
   repositories: ["hello-world"], permissions: { issues: "write" } } })` on this same `send`. `prepare` gives
   `auth: Auth.App()`. `send` asks `auth({ type: "app" })` for JWT 2 and hands the wire `Auth.Token(JWT 2)`.
5. The wire sends `POST <api-url>/app/installations/678/access_tokens` with `authorization: Bearer <JWT 2>` and the body
   `{"repositories":["hello-world"],"permissions":{"issues":"write"}}`. GitHub answers 201 with `ghs_abc`.
6. `call` decodes the answer; `adapter` resolves `{ data }`. auth-app caches `ghs_abc` for 59 minutes and returns it. The
   Layer is built.
7. Later, `GitHub.call(GetRepo, { params: { owner: "o", repo: "hello-world" } })`: `prepare` gives `Auth.Login()`. `send`
   asks auth-app again with the same options, hits its cache, and hands the wire `Auth.Token(ghs_abc)`.
8. After 59 minutes, step 7's ask misses the cache, and steps 4 to 6 run again inside that call. If GitHub answers 502
   then, the call fails `GitHubError { operation: "GET /repos/{owner}/{repo}", reason: LoginFailed { login:
   "installation", cause: ServerError { status: 502, mayHaveApplied: true } } }`.

## Generators

- `(a)` App ids: whole numbers from 1 to 10,000,000.
- `(b)` Installation ids: the same range, drawn apart from `(a)`.
- `(k)` Keys: a pool of three throwaway RSA-2048 key pairs made with WebCrypto when the file loads (keygen is slow, so
  draws pick from the pool), each written as PKCS#8 PEM text, with its public half kept to check signatures. Never a
  real key, never stored.
- `(w)` Keys that cannot sign, each class every run: an OpenSSH header block, a PKCS#8 PEM whose body is broken and holds
  a marker, plain text holding a marker, the empty text, the lone line `-----BEGIN RSA PRIVATE KEY-----` (auth-app's own
  special case), and an EC P-256 PKCS#8 key (a well-formed PEM that WebCrypto refuses for RS256).
- `(o)` A key of another pair: a good PKCS#8 RSA key that is not the App's. It passes every check before GitHub's and
  reaches the fake's signature check, which answers 401 as GitHub does.
- `(i)` A wrong App id: the App's key, with an id other than the one the fake knows. It reaches the fake's `iss` check
  (401).
- `(n)` Narrowing: `repositories` absent or 1 to 5 drawn names; `permissions` absent or 1 to 6 keys drawn from
  `Permissions`' keys, each with a level that key takes; all four mixes every run.
- `(p)` Route kinds, each every run: a `login` route, an `auth: "app"` route, an `auth: "none"` route, a `login` route
  with a per-call token.
- `(r)` GitHub's answers at the check: 401, 403, 404 and 422 with a message; 500 and 502; a 201 with `token` or
  `expires_at` missing and a marker in `token`.
- `(s)` Secret forms: the key text, each JWT and each installation token, in every form `tokenForms`
  (`src/GitHub.test-support.ts:630`) makes of a text.
- `(t)` Time moved by `vi.setSystemTime` (only `Date` is faked; auth-app reads `Date.now`): 0, 30 minutes, 59 minutes
  less 1 second, 59 minutes and 1 second, 61 minutes.

## Laws

| Id  | Law                                                                                                                                                                                                                                                                                                                                                                             | Kind                                         | Inputs                                                          | Plant that turns it red                                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | With an App login, a `login` route and an `auth: "app"` route go with a JWT whose header is `{"alg":"RS256","typ":"JWT"}`, whose `iss` is the App id, whose `exp` is `iat` plus 600, and whose signature verifies with the key's public half; a `none` route goes with nothing; a per-call token goes as given                                                                  | test, `src/Login.test.ts`                    | `(a)`, `(k)`, `(p)`                                             | Send an `auth: "app"` route as `Auth.Login` of the wire (no token): the `(p)` app class goes red. Sign with `iss` set to a fixed id: `(a)` goes red                                                                                         |
| L2  | With an installation login, a `login` route goes with exactly the token the fake answered, an `auth: "app"` route with a JWT that verifies, a `none` route with nothing, a per-call token as given                                                                                                                                                                              | test, `src/Login.test.ts`                    | `(a)`, `(b)`, `(k)`, `(p)`                                      | Send `auth: "app"` routes with the installation token: the `(p)` app class goes red                                                                                                                                                         |
| L3  | The token ask goes to `installation_id` = the drawn id, and its body holds exactly the repositories and permissions asked; a part left out is absent, never `null`, `[]` or `{}`                                                                                                                                                                                                | test, `src/Login.test.ts`                    | `(b)`, `(n)`                                                    | Always send `permissions: {}` when none was asked: the `(n)` "permissions absent" mixes go red. Drop `repositories`: the "repositories given" mixes go red                                                                                  |
| L4  | The client keeps no token: calls within auth-app's window send one token ask, five calls at once also one, and after the window a call asks again and is sent with the new token                                                                                                                                                                                                | test, `src/Login.test.ts`                    | `(t)`, `(k)`                                                    | Keep the first token in a `Ref` in `logIn`: the 59 min 1 s and 61 min classes go red. Make auth-app per call: the 30-minute class sends two asks and goes red                                                                               |
| L5  | The login is checked when the Layer is built: an App login sends exactly one `GET /app`, an installation login exactly one token ask, before any call; a refusal fails the build with `GitHubError { operation: <that route>, reason: LoginFailed { login, cause: <the reason the token route gave> } }`, and nothing else is sent                                              | test, `src/Login.test.ts`                    | `(r)`, `(i)`, `(o)`                                             | Check on the first call instead of at build: every `(r)` class builds and goes red. Map every refusal to `ServerError`: the 4xx classes go red                                                                                              |
| L6  | A key that cannot sign stops the build with `LoginFailed { cause: KeyRefused }`, and the fake is sent nothing                                                                                                                                                                                                                                                                   | test, `src/Login.test.ts`                    | `(w)`                                                           | Catch the signing failure and send the request with no token: the fake sees a request and every `(w)` class goes red                                                                                                                        |
| L7  | No secret shows: no form of the key, a JWT or a token is in a failure's reachable strings (`reachable`, `src/GitHub.test-support.ts:638`), in `Cause.pretty` of it, in any span's text (`spanText`) or in any log line, on success and on each failure                                                                                                                          | test, `src/Login.test.ts`                    | `(s)` over `(r)`, `(w)`, `(o)` and a success                    | Keep the `SchemaError` as the cause of the token route's `Undecodable`: the `(r)` "token present, `expires_at` missing" class shows the token and goes red. Put the request's `authorization` in a span attribute: the success run goes red |
| L8  | A Token login on an `auth: "app"` route dies naming the route and never the token, and sends nothing; a per-call token cast onto an `auth: "app"` route dies the same way                                                                                                                                                                                                       | test, `src/Login.test.ts`                    | `(p)` app class, drawn tokens                                   | Send the app route with the login's token: the fake sees a request and it goes red                                                                                                                                                          |
| H10 | Through `GitHubLive.layer` over the stand-in `fetch`, App and installation logins send the token ask to `api-url` plus the route's path (GitHub's host and an Enterprise `/api/v3` address), with our `accept`, `x-github-api-version`, `user-agent` and `authorization: Bearer <jwt>`; a redirect off the origin drops it; the next call carries `Bearer <installation token>` | test, `src/GitHubLive.test.ts`               | `addresses` (`src/GitHubLive.test-support.ts:76`), `(k)`, `(n)` | Give auth-app its default `request` (global `fetch`): the stand-in never sees the token ask and the build fails or reaches the network, and it goes red                                                                                     |
| T19 | `GitHubLive.layer` with a Token login fails with `never`; with an App or installation login with `GitHubError \| RateLimited`; a plain text is no `key`                                                                                                                                                                                                                         | type, `src/GitHubLive.types.test.ts`         | none: compile-time                                              | Give every login's Layer `GitHubError`: the Token line fails                                                                                                                                                                                |
| T20 | `route(..., { auth: "app" })` compiles and any other text does not; an `auth: "app"` route takes no per-call `token`; `Login.Installation` refuses an unknown permission key and a level the description lacks (`workflows: "read"`)                                                                                                                                            | type, `src/Login.types.test.ts`              | none: compile-time                                              | Widen `Check.Settings.auth` to `string`; let `CallOptions` give `token` to app routes                                                                                                                                                       |
| T21 | `Permissions`' type is exactly the description's `app-permissions`, both ways                                                                                                                                                                                                                                                                                                   | type, `src/Login.types.test.ts`              | none: compile-time                                              | Leave `workflows` out of `Permissions`; give it `"read"`                                                                                                                                                                                    |
| P1  | The manifest has two dependencies, `@kalfa/config` and `@octokit/auth-app` (from the catalog, pinned exact at 8.3.1), and still names no other repo package                                                                                                                                                                                                                     | test, `src/Package.test.ts` (widened)        | none: reads files                                               | Write `^8.3.1` in the catalog; add `@kalfa/secrets` to the dependencies                                                                                                                                                                     |
| W1  | In workerd (Alchemy's local dev, no `nodejs_compat`), an App login and a narrowed installation login over the fake, with a throwaway PKCS#8 key sent in by the test: the JWT verifies in Node, the login route carried the fake's token, the token ask carried the narrowing                                                                                                    | integration, `src/Login.integration.test.ts` | one `(k)` key and one `(n)` draw per run, generated             | Import `node:crypto` in `internal/login.ts`: the Worker fails to load without `nodejs_compat` and it goes red                                                                                                                               |
| W2  | In workerd, a PKCS#1 key (made with `node:crypto` in the test) stops the start with `LoginFailed { cause: KeyRefused }` whose message names PKCS#8                                                                                                                                                                                                                              | integration, `src/Login.integration.test.ts` | one fresh key                                                   | Read a key failure as success with no token: the Worker answers built and it goes red                                                                                                                                                       |

Why not generated where a law has no draws: T19 to T21 are compile-time; P1 reads the package's own files; W1 and W2
start workerd once per run, so they draw one value each run and the Node laws carry the classes.

W1 and W2 start workerd and bind a port, so they are `*.integration.test.ts`: they run in main's full run
(`.github/workflows/scheduled.yaml`, the `integration` leg) and never on the laptop. L1 to L8 are their stand-in in Node,
on the same `logIn` and the same fake; no stand-in can show that auth-app's WebCrypto build is the one bundled and loads
in workerd, which is all W1 and W2 add. The builder runs them once in the cloud session before handing back.

## Files

| File                                                                                 | What changes                                                                                                         | Product lines expected    |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `kalfa/github/src/Login.ts`                                                          | `App`, `Installation`, `Permissions`, `Login` union                                                                  | 120                       |
| `kalfa/github/src/internal/login.ts`                                                 | new: `logIn`, the token route, the adapter, the error mapping                                                        | 160                       |
| `kalfa/github/src/GitHub.ts`                                                         | `Auth.App`, route `auth: "app"`, `CallOptions`, `prepare`'s app check, `KeyRefused`, `LoginFailed`, the reason union | 60                        |
| `kalfa/github/src/internal/Check.ts`                                                 | `Settings.auth` takes `"app"`                                                                                        | 5                         |
| `kalfa/github/src/GitHubLive.ts`                                                     | today's body becomes the wire sender; `logIn` on top; the Layer's error type                                         | 30                        |
| `kalfa/github/src/TestGitHub.ts`                                                     | the route-auth unions it names                                                                                       | 5                         |
| `kalfa/github/README.md`                                                             | "Log in as the App" section, `auth: "app"`, `LoginFailed`, what never shows, the PKCS#8 note, the one dependency     | 0 (prose, about 70 lines) |
| `kalfa/github/package.json`                                                          | `@octokit/auth-app` dependency; `alchemy` and `@alchemy.run/cloudflare` dev dependencies                             | 0                         |
| `pnpm-workspace.yaml`, `pnpm-lock.yaml`                                              | catalog line `'@octokit/auth-app': 8.3.1`; `pnpm install`                                                            | 0                         |
| `kalfa/github/src/Login.test.ts`, `Login.test-support.ts`                            | new: L1 to L8, the key pool, the JWT check, the fake answers, the recorder                                           | 0 (tests, about 550)      |
| `kalfa/github/src/Login.types.test.ts`                                               | new: T20, T21                                                                                                        | 0 (about 90)              |
| `kalfa/github/src/login-worker.test-support.ts`                                      | new: the Worker W1 and W2 talk to; names nothing of this repo (P2)                                                   | 0 (about 90)              |
| `kalfa/github/src/Login.integration.test.ts`                                         | new: W1, W2, with transport's Alchemy local-dev set-up                                                               | 0 (about 160)             |
| `kalfa/github/src/GitHubLive.test.ts`, `GitHubLive.types.test.ts`, `Package.test.ts` | H10; T19 widened; P1 widened                                                                                         | 0 (about 120)             |

## Size

About 380 product lines and 1,000 test lines, in three slices, each landing whole:

1. **Who a route is sent as.** `auth: "app"` on routes, `Auth.App`, `CallOptions`, `KeyRefused`, `LoginFailed` in the
   reason union, and the Token login dying on an app route. Laws T20 (route half) and L8. About 2 agent hours.
2. **The two logins.** `Login.App`, `Login.Installation`, `Permissions`, `internal/login.ts`, the wire split in
   `GitHubLive.ts`, the catalog and dependency. Laws L1 to L7, H10, T19, T20 (Login half), T21, P1. About 5 agent hours.
3. **workerd and the README.** The Worker test support, W1, W2, the dev dependencies, the README section. About 2 agent
   hours, most of it the first local-dev run.

## Glossary

No new entry. `@kalfa/github` has no glossary: its words are GitHub's own (`.kalfa/glossary/GLOSSARY-MAP.md` line 93,
decision 0050). "Installation token" stays GitHub's word, said only here and in `@kalfa/codehost/github`
(`kalfa/codehost/GLOSSARY.md`, access grant).

## Boundaries with the next tickets

- **1954** (the narrowed token, its expiry and what it opened): the token route's `success` Schema already decodes
  `expires_at`, `permissions`, `repository_selection` and `repositories`, and auth-app returns them. 1954 adds a public
  read of that answer beside `logIn`, and changes nothing on the login path.
- **2662** (access grants) finds the installation with an `auth: "app"` route on an App login, and builds one Layer per
  grant. Both work as built here.
- **2667** converts the owner's key to PKCS#8 once (`openssl pkcs8 -topk8 -nocrypt`) and records the App id.

## What this cannot tell us

- No request reaches the real GitHub, and no real key is used, by rule. That a real App id and key pass `GET /app` is
  first seen in 2667's owner step.
- The refresh laws move `Date` by hand; nothing waits an hour, and a token GitHub revokes inside auth-app's 59 minutes is
  not handled here (GitHub answers 401 to that call as a `ClientError`).
- auth-app's token ask runs in a `github.call` span of its own, not under the caller's span: the adapter runs in the
  context `logIn` was built in, since auth-app passes no context through.
- auth-app writes to `console.warn` only from its `hook`, which the client never calls; no law watches the console.

## Open questions

None for the owner. Each call above follows a settled note or is how the code does what one says. The one call under
80% that the lead may want to turn is the PKCS#8 check, at the top.

## Findings

- **The Alchemy local-dev set-up is copied, and this adds a fourth copy.** About 70 lines of `deploy(...)` set-up stand
  in `kalfa/transport/src/cloudflare/PlatformLaws.integration.test.ts`, `GatewayLaws.integration.test.ts` and
  `Platform.integration.test.ts` (`rg -l "alchemy/Deploy" kalfa`). A shared helper in `@kalfa/quality/vitest` would
  hold it once. Not fixed here: it is outside `kalfa/github`.
- **Cloudflare's own test pool cannot be used in this repo yet.** `@cloudflare/vitest-pool-workers` 0.23.0, its latest,
  peers on `vitest ^4.1`; the catalog pins vitest 5.1.2 (`pnpm-workspace.yaml`). Any package that wants Cloudflare's
  standard pool waits for a release that takes vitest 5.
