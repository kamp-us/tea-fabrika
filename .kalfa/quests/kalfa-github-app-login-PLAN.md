Approved by the lead agent, builds ticket 1953; body 0b34c8eae793
Plancheck-Version: 3

# Plan: @kalfa/github, log in as the App (ticket 1953)

This is the kalfa packages (`kalfa/`), new work: not today's frozen version. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/1953, a build ticket of the protocol
https://github.com/kamp-us/tea-fabrika/issues/1753. Its one blocker, Secrets' signing with a given key
(https://github.com/kamp-us/tea-fabrika/issues/2053, slice 2110, pull request 2406, plan
`.kalfa/quests/kalfa-secrets-2110-PLAN.md`), merged at f35dc619f. The previous GitHub slices are the live Layer
(ticket 1945, plan `.kalfa/quests/kalfa-github-token-PLAN.md`) and pages (ticket 1946, pull request 2407, plan
`.kalfa/quests/kalfa-github-pages-PLAN.md`).

It lands as one pull request that says `Closes #1953`. One build agent writes the laws commit first, sees each law red,
then writes the product commit. The last acceptance criterion, one `GET /app` against the real GitHub with our App's key,
needs a person: see "Doubts, at the top", item 1.

```ts
// The whole idea, a sketch. Nothing here was type-checked.
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import { Signature, SigningKey } from "@kalfa/secrets";

// The app declares its given signing key, as Secrets' README shows. `MaySignWith` is the app's proof key.
const AppKey = SigningKey.given("github/app-key", { algorithm: Signature.rsaPkcs1v15Sha256, sign: MaySignWith, place: "memory" });

// The App login holds the App id and the key. The client names no store and no permission.
const login = new GitHub.Login.App({ appId: "5640348", key: AppKey });

// Layer<GitHub, GitHubError, HttpClient | Secrets | MaySignWith>: the key's needs show in the Layer's needs.
// Building it signs one JWT and sends GET /app; a wrong key or App id stops the start with LoginFailed for "app".
const live = GitHubLive.layer({ login, settings });

// A route declared `auth: "app"` is sent with the App token (a JWT the client signs with the key).
const GetApp = GitHub.route("GET /app", { auth: "app", success: Schema.Struct({ id: Schema.Int, slug: Schema.String }) });

// The JWT alone, for a caller that needs it:
// Effect<Redacted<string>, SecretMissing | SecretsUnavailable | E, R | Secrets>
const token = GitHub.Login.appLogin(AppKey, "5640348");
```

## Doubts, at the top

The owner is away, so every call below is taken. Two need a person or sit under 80%:

1. **The real `GET /app` with our App's key cannot run here, and should not run from a repository secret. It waits for
   one command on the owner's Mac.** This is the blocker for the last acceptance criterion. Facts found while planning:
   - This cloud session holds no App key. The key sits in the owner's macOS keychain, the item that
     `.agents/skills/lead/scripts/botpush.mjs` reads (`security find-generic-password -s fabrika-github-app-key -a fabrika -w`).
   - No workflow file of the repository reads any repository secret today; every job uses only `github.token`. (The
     repository's secret list itself could not be read from here: the session's proxy refuses that API path.)
   - Decision 0077 turned down a long-lived key in the repository's settings for CI, because "nothing long-lived then
     sits in the repository's settings to leak or rotate". The App key is a write credential, and a hand-started proof run
     (`scheduled.yaml` on a branch) runs that branch's own workflow file, so anyone who can push a branch could print a key
     the workflow hands to a test.

   So the plan splits the real check in two:
   - **I3, in every proof run, no key needed.** A fresh throwaway RSA key with our App's public id, and a made-up App id,
     against the real `GET /app`. Read while planning (2026-11-29, a throwaway key, from this cloud session): our App id
     with a wrong key answers `401 {"message":"A JSON web token could not be decoded",...}`, and an unknown App id answers
     `404 {"message":"Integration not found",...}`. Both reach GitHub, prove the JWT's shape is read, and prove a wrong
     key and a wrong App id stop the start.
   - **I4, the one `GET /app` with our App's key.** The law skips, with its reason, when `KALFA_GITHUB_APP_KEY` is not
     set, so in CI it always skips. The owner runs it once on the Mac, by name, with the host-run yes:

     ```sh
     KALFA_GITHUB_APP_ID=5640348 \
     KALFA_GITHUB_APP_KEY="$(security find-generic-password -s fabrika-github-app-key -a fabrika -w)" \
     FABRIKA_HOST_RUN_OWNER_APPROVED=1 \
     nice -n 15 pnpm exec vitest run kalfa/github/src/GitHubLive.integration.test.ts
     ```

     It prints nothing of the key or the token. The pull request quotes what came back (the App's `id` and `slug`, and
     the test's pass line). Lean: the pull request stays open until that run, 70%, because the ticket's criterion asks
     for it; the lead may instead merge and post the run on the ticket, which is the owner's call.

   The other way, for the owner to pick instead: put the key in a GitHub Actions environment with a required reviewer,
   read only by an environment-gated job, so each use waits for a person's yes. It still keeps a long-lived key in the
   repository's settings, which 0077's reason argues against. Not recommended, 80%.

2. **An `auth: "app"` route under a plain-token login fails as `LoginFailed` for `app`, not as a defect, 75%.** The
   types cannot see which login the live Layer holds, so this is reachable by ordinary code: an app built with
   `Login.Token` that calls a caller's App-only route. A failure in `GitHubError`, which every caller already handles,
   says "could not log in as the App", which is true. The doubt: it is a wiring fault in the app, which this package
   elsewhere makes a defect (a token on an `auth: "none"` route dies). What would settle it: the first caller that
   declares an App route (`@kalfa/codehost/github`, finding the installation). Changing it is one line and one law cell.

## What changes, in one paragraph

`Login` gains `App`, which holds an App id and a given RSA signing key typed `SigningKey.Any<Signature.RsaPkcs1v15, R, E>`.
`Login.appLogin(key, appId)` builds a JWT itself: the header `{"alg":"RS256","typ":"JWT"}` and the claims
`{ iat: now - 60, exp: now + 540, iss: appId }` from Effect's `Clock`, each written as base64url JSON, signs the two
parts with the key's `sign`, and gives the whole token as a `Redacted`. A route may say `auth: "app"`. The live Layer
over an App login keeps one App token and signs a new one when it is 8 minutes old; it sends the App token on `"login"`
and `"app"` routes and none on `"none"` routes. When the Layer is built it signs the first token and sends `GET /app`
with it, and any failure there stops the start as `GitHubError` with a new reason, `LoginFailed { login: "app", cause }`.
`@kalfa/github` now imports `@kalfa/secrets`'s root entry, for types only, so it moves up one layer.

## Searched first

- `rg -il "app login|github app|signing key|jwt|LoginFailed|app key"` and `rg -il "repository secret|actions secret"`
  over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns` and `.kalfa/runbooks`. Hits read:
  - Decision 0074: a GitHub App's key is a given signing key in `@kalfa/secrets/keychain` or `/file` on a laptop, put
    in by a person; the client takes the declaration as an argument and names no store. Followed.
  - Decision 0077: a long-lived key in the repository's settings was turned down for CI. Followed (Doubts, item 1).
  - Decision 0055: an outside account is linked by authorizing our App. Not this ticket (that is the device flow).
  - Decision 0058: the client names no operation; logins sit behind its calls. Followed: `GET /app` is the start
    check's own route, not an exported operation.
  - Decision 0063: span names `<package>.<call>`. Followed: `github.app-login`.
  - Decision 0057: Secrets checks a proof is for this secret. Followed: the client passes the app's own declaration
    through, so the proof check is Secrets'.
  - `.kalfa/glossary/GLOSSARY-MAP.md`: GitHub is not a context, so this package has no glossary.
- The protocol ticket 1753 and its comments (read whole): `Login` is a `_tag` union with `App { appId: string, key }`;
  `appLogin: <R, E>(key: SigningKey.Any<Signature.RsaPkcs1v15, R, E>, appId: string) => Effect<Redacted<string>,
  SecretMissing | SecretsUnavailable | E, R | Secrets>`; `LoginFailed { login: "app" | "installation" | "user", cause }`;
  ruling 12: an App login is checked when the Layer is built, at the cost of no start while GitHub is down; the client
  imports only Secrets' core; `sign` gives raw bytes and the version, and the client builds its own JWT.
- No note under `docs/` names ticket 1953 or an App login.

## What was read in the installed versions

- **Effect 4.1.3** (with the repo's patch). `Effect.cachedWithTTL(self, ttl)` takes a function of the `Exit`, so a
  failure can be kept for 0 and retried (`Effect.ts:14617`); under it, `makeCachedUnsafe` in `internal/effect.ts`
  shares one running fiber among every caller that waits, so calls at the same moment sign once. `Base64Url.encode`
  takes a `Uint8Array` or a string (`effect/encoding`). `Clock` gives the time, so `TestClock` drives it.
- **`@kalfa/secrets` on main.** `SigningKey.Any<A, R, E>` is `SigningKey<A, R, E>`: `sign(bytes)` gives
  `Signed<A> { signature, version, algorithm }` and fails `SecretMissing | SecretsUnavailable | E`, needing
  `R | Secrets`. `SigningKey.given` gives `Given<N, A, I>`, a key with `E = never` and `R` the proof key. The memory
  store (`@kalfa/secrets/memory`) holds keys already read by `Signer.read`, and `SecretsMemory.recorder` keeps each
  `Signed` fact. `Secrets.sign` checks the declaration by reference and the proof's object, and records `Signed` before
  the signature comes back.
- **`kalfa/github` on main.** `Login` is `Token` alone (`src/Login.ts`). A route's `auth` is `"login" | "none"`
  (`Check.Settings`, `AuthKind`). `GitHub.Auth` is `Login | None | Token`. `GitHubLive.layer` is
  `Layer<GitHub, never, HttpClient>` and reads the login only when a call is sent; `FitsHeader` checks a token is
  RFC 6750 `token68` (a JWT, base64url parts joined by `.`, fits).
- **Today's lead tooling** (`.agents/skills/lead/scripts/botpush.mjs`, frozen, read only): it signs the App JWT with
  `{ alg: "RS256", typ: "JWT" }` and `{ iat: now - 60, exp: now + 540, iss: APP }` and it works against GitHub every
  day. The claims here are the same.
- **Lint and layers.** `.oxlintrc.json`'s `kalfa/github/src/**` override refuses `@kalfa/**`; its octokit group shows
  the `allowTypeImports: true` way, and its comment warns that a `!` exemption in one group un-restricts the package in
  the others. `layer-rules.json` has `kalfa-github` at layer 2 importing `kalfa-config`, and `kalfa-secrets` at layer 2.

## How others do it

- **GitHub's docs** on the App JWT were not fetched: the session's network refused `docs.github.com`. From memory,
  marked as such: the JWT is RS256; `iat` 60 seconds in the past to allow for clock drift; `exp` at most 10 minutes
  ahead; `iss` the App id or the App's client id. What was read for real: `botpush.mjs`'s claims, which GitHub
  accepts daily, and the two real refusals in Doubts, item 1.
- **RFC 7519 (JWT) and RFC 7515 (JWS compact form)**, not fetched, from memory: the token is
  `base64url(header) "." base64url(claims) "." base64url(signature)`, unpadded, and the signature is over the ASCII of
  the first two parts with the dot.
- **Octokit's `@octokit/auth-app`** (not fetched; from memory): signs the same claims, caches the JWT, and makes a new
  one shortly before it expires. The plan does the same, through Effect's cache rather than a hand-made one.
- **Effect** gives the cache (`cachedWithTTL`) and the clock. Elm and Erlang/OTP have no App login of their own; the
  OTP answer to "a value that goes stale" is a process that holds it and makes it again, which is what the cached effect
  is.

The plan follows botpush's claims and Octokit's reuse window, and Effect for the cache.

## The shape

### `Login.ts`

```ts
// A sketch.
import type { Secrets, SecretMissing, SecretsUnavailable, Signature, SigningKey } from "@kalfa/secrets";
import { Base64Url } from "effect/encoding";
import { Clock, Data, Effect, Redacted } from "effect";

export class Token extends Data.TaggedClass("Token")<{ readonly token: Redacted.Redacted<string> }> {}

/** The GitHub App itself: its id (or client id) and its given signing key. */
export class App<R, E> extends Data.TaggedClass("App")<{
  readonly appId: string;
  readonly key: SigningKey.Any<Signature.RsaPkcs1v15, R, E>;
}> {}

export type Login = Token | App<any, any>;

/** What the live Layer needs for a login: nothing for a token, Secrets and the key's own needs for the App. */
export type Needs<L extends Login> = L extends App<infer R, infer _E> ? R | Secrets.Secrets : never;

/** What building the live Layer fails with: nothing for a token, which is not checked, a GitHubError for the App. */
export type Failure<L extends Login> = L extends App<any, any> ? GitHubError : never;

const HEADER = Base64Url.encode(JSON.stringify({ alg: "RS256", typ: "JWT" }));

/** An App token: a JWT the client writes and the key signs. Span `github.app-login`, no attributes. */
export const appLogin = Effect.fn("github.app-login")(function* <R, E>(
  key: SigningKey.Any<Signature.RsaPkcs1v15, R, E>,
  appId: string,
) {
  // The loud guard where the types have a hole (a cast, `any`): an RSA JWT signed by another algorithm is never sent.
  if (key.algorithm.name !== "rsaPkcs1v15Sha256") {
    return yield* Effect.die(`${key.name} is not an RSA key, and a GitHub App signs with RS256`);
  }
  const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
  const body = `${HEADER}.${Base64Url.encode(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }))}`;
  const signed = yield* key.sign(new TextEncoder().encode(body));
  return Redacted.make(`${body}.${Base64Url.encode(signed.signature)}`);
});
// Effect<Redacted<string>, SecretMissing | SecretsUnavailable | E, R | Secrets>
```

`Login.ts` imports only types from `@kalfa/secrets`. `GitHubError` and `LoginFailed` stay in `GitHub.ts`, so `Failure`
reads `GitHubError` as a type import from `./GitHub.ts`. Whether `Data.TaggedClass` takes class type parameters in its
type argument is for the build to confirm; if not, `App` is a plain `_tag: "App"` interface with a `Login.app(...)`
constructor, same fields.

### `GitHub.ts`

```ts
// A sketch.
/** GitHub turned the login back, or it could not be made: the start check, or a later App token. */
export class LoginFailed extends Schema.TaggedError<LoginFailed, { readonly brand: unique symbol }>()("LoginFailed", {
  login: Schema.Literals(["app"]),     // "installation" and "user" join with their tickets: a widening
  cause: Schema.Defect(),              // the GitHubError of GET /app, a Secrets error, or the key's own E
}) {}

export class GitHubError ... {
  operation: Schema.String,
  reason: Schema.Union([ClientError, ServerError, Unavailable, Undecodable, LoginFailed]),
}

export type Auth = Data.TaggedEnum<{
  Login: {}; None: {}; Token: { readonly token: Redacted.Redacted<string> };
  /** The App token: a route declared `auth: "app"`. */
  App: {};
}>;

// Route's last type parameter widens to "login" | "none" | "app", and so does every type that names it
// (AnyRoute, Input, Success, Services, Pageable, the fake's types).
// CallOptions: a token only on a route that is "login" and nothing else.
export type CallOptions<Op extends AnyRoute> =
  Op extends Route<RouteName, Schema.Constraint, Schema.Constraint, Schema.Constraint, "json" | "text", infer A>
    ? [Exclude<A, "login">] extends [never] ? { readonly token?: Redacted.Redacted<string> } : { readonly token?: never }
    : never;

// prepare: a token on a route that is not "login" dies, naming the route and never the token (today's "none" check,
// widened to "app"); `auth: "app"` gives Auth.App().
```

### `internal/Check.ts`

```ts
// A sketch.
export interface Settings {
  readonly body?: "json" | "text";
  readonly auth?: "none" | "app";
}
// AuthKind is unchanged in form: every auth the options may say, and "login" when they may say none.
```

### `GitHubLive.ts`

```ts
// A sketch.
export const layer = <L extends Login.Login>(options: {
  readonly login: L;
  readonly settings: Settings.Values;
}): Layer.Layer<GitHub.GitHub, Login.Failure<L>, HttpClient.HttpClient | Login.Needs<L>> =>
  Layer.effect(GitHub.GitHub, Effect.gen(function* () {
    // For an App login: the context the key needs, taken once at build, and one App token shared by every call.
    // A token is kept 8 minutes (it is valid 9 from its iat + 60); a failure is kept for nothing, so the next call signs again.
    const appToken = login._tag === "App"
      ? yield* Login.appLogin(login.key, login.appId).pipe(
          Effect.provideContext(yield* Effect.context<Login.Needs<L>>()),
          Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? "8 minutes" : 0)),
        )
      : undefined;

    const failed = (operation: string) => (cause: unknown) =>
      new GitHub.GitHubError({ operation, reason: new GitHub.LoginFailed({ login: "app", cause }) });

    // In send, the token of a request:
    //   Login: the App token for an App login, else the plain token
    //   App:   the App token, or, under a plain-token login, LoginFailed with cause "the GitHub service holds no App login"
    //   Token: the call's own token;  None: no token
    // A failed App token fails the request as LoginFailed for its route, before anything is sent.

    const service = { send, poll };

    // The start check (ruling 12): GET /app with the first App token, through `call` itself, so it has its span and its
    // reading. Any failure (a refusal, a 5xx, no answer, a Secrets error, the key's own error) stops the start.
    if (login._tag === "App") {
      yield* GitHub.call(StartCheck, {}).pipe(
        Effect.provideService(GitHub.GitHub, service),
        Effect.mapError(failed("GET /app")),
      );
    }
    return service;
  }));

const StartCheck = GitHub.route("GET /app", { auth: "app" }); // no success read: a 2xx is the check
```

A `Token` login keeps today's type: `Layer<GitHub, never, HttpClient>`, and nothing is checked or sent at build (T19
stays as it is). `TestGitHub.ts` needs no new behavior: the fake does not read `auth`, so it answers an `"app"` route as
any other; only its types widen with `Route`'s.

## One value traced: building the live Layer as our App, then one App call

The app declares `AppKey` as above, its memory store holds a read RSA key at item `app-key`, version `1`, and the route
`github/app-key -> memory/app-key`. The clock reads 2026-11-29T10:00:00.400Z, 1795946400 whole seconds.

1. `GitHubLive.layer({ login: new Login.App({ appId: "5640348", key: AppKey }), settings })` is built. The login is an
   App, so the Layer takes its context (Secrets, and the app's proof key) and makes the cached App token.
2. The start check runs `call(StartCheck, {})` against the service it just made: span `github.call`,
   `kalfa.github.operation: GET /app`. `prepare` gives a request with `auth: App`.
3. `send` asks the cached App token. Nothing is cached, so `appLogin` runs, span `github.app-login`: the key is RSA;
   `now` is 1795946400; the body is `eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.` + base64url of
   `{"iat":1795946340,"exp":1795946940,"iss":"5640348"}`.
4. `AppKey.sign(bytes)` asks the app's proof key, then `Secrets.sign`: the memory store signs, the public key of
   version `1` is kept, `Signed { name: "github/app-key", store: "memory", version: "1" }` is recorded, and the
   signature comes back. The token is `body + "." + base64url(signature)`, held as a `Redacted`, and cached until
   10:08:00.4.
5. The token fits `token68`; the request goes to `https://api.github.com/app` with `authorization: Bearer <token>`.
6. GitHub answers 200 with the App's record. The start check passes; the Layer is built.
7. At 10:03 a caller runs a route declared `auth: "app"` (say, the App's installations). `send` asks the cached
   token: it is 3 minutes old, so the same token is sent, and nothing is signed or recorded.
8. At 10:08:01 the next call finds the cache expired, signs a new token (step 3 and 4 again, a second `Signed` fact),
   and sends that.

Two ways it goes wrong:

- The store holds another App's key. Step 6 answers `401 {"message":"A JSON web token could not be decoded"}`. `call`
  fails with `GitHubError { operation: "GET /app", reason: ClientError { status: 401, ... } }`, and the Layer's build
  fails with `GitHubError { operation: "GET /app", reason: LoginFailed { login: "app", cause: <that GitHubError> } }`.
  The app does not start.
- At 10:08:01 the store cannot answer. The call fails with `GitHubError { operation: <its route>, reason: LoginFailed
  { login: "app", cause: SecretsUnavailable } }` and nothing is sent. The failure is not cached, so the next call signs
  again.

## Generators

Every generator is an Effect `Arbitrary` on the package's seed, as 1944's to 1946's are, and each law applies every
class to each drawn value, so every class is reached in every run (the pattern in
`kalfa/github/src/GitHub.test-support.ts`). They live in a new `kalfa/github/src/App.test-support.ts`. Keys are real
RSA keys, two made once per process with `node:crypto` and read through `Signer.layer`'s `read` into the memory store,
as Secrets' own signer test support does (it is not imported: each package keeps its own test support). The
proof key is a test service, `MayAppSign`, as Secrets' `MaySign` is.

- **`appIds`**: (a) an App id of digits; a client id such as `Iv23li` plus letters and digits; a text with `"`, `\`,
  a letter past ASCII and a control character, so the claims' JSON must escape it.
- **`clocks`**: (b) a `TestClock` time of whole seconds and one with milliseconds, from 2001 to 2100.
- **`keys`**: (c) the first key at version 1; the second key put over it (version 2), so the signature must come from
  the key the store holds now.
- **`keyFailures`**: (d) the item is empty (`SecretMissing absent`); the item holds a value, not a key (`SecretMissing
  kind`); the item holds an Ed25519 key (`SecretMissing algorithm`); the store fails (`SecretsUnavailable`); the key is
  wrapped by a test guard whose own error `Refused` (the `E` of `SigningKey.Any`) fails the sign. Each is a sign that
  reaches Secrets, so it passes the algorithm check first.
- **`forcedKeys`**: (e) an Ed25519 key declared with `SigningKey.given` and handed to `appLogin` and `Login.App`
  through a cast, so it passes the types and reaches the algorithm check.
- **`startAnswers`**: (f) what the stand-in `fetch` answers to the start's `GET /app`: 200 with the App's record; 401
  with GitHub's real body (vector); 404 with GitHub's real body (vector); 403 with the rate limit's message; 500, 502
  and 503; no answer (the stand-in fails the fetch); and a sign that fails, from (d).
- **`routes`**: (g) under an App login, a route of each auth: `"login"` (unsaid), `"app"` and `"none"`, each a GET and
  a POST from `GitHub.test-support.ts`'s routes.
- **`tokenLogins`**: (h) a plain-token login (a generated `token68` token) and a route declared `auth: "app"`.
- **`ages`**: (i) a second call made at 0 s, 1 s, 7 min 59 s, 8 min and 9 min after the first token was signed, and
  2 to 8 calls started at the same moment once the cache has run out.
- **`markers`**: (j) a generated marker text inside the App id (it is in the signed bytes), and each run's own token,
  its signature part and its signed-bytes part, each looked for as written and base64url-decoded.
- **`forcedTokens`**: (k) a call of an `"app"` route given `{ token }` through a cast, so it passes `CallOptions` and
  reaches `prepare`'s check.
- **`laterFailures`**: (l) a Layer that built, then, once the token is 8 minutes old, a store that fails or a key
  removed from the store, and then a store that answers again.

## Laws

Run caps: an RSA sign with a key already read is about a millisecond, and every law runs in memory over the stand-in
`fetch` from `GitHubLive.test-support.ts`, so each property law runs 100 runs and should stay under 20 s on the laptop.
The builder reports any law over 10 s and lowers its run count, never its classes. One build agent writes these laws
first, as one commit, and sees each red before the product commit: every law below fails to compile or fails at run
time on main, since `Login.App`, `appLogin`, `auth: "app"` and `LoginFailed` do not exist there.

No law here is host-only in the launchd, window, process or signal sense. I3 and I4 reach the real GitHub, so they are
`.integration.` laws: the laptop refuses the file by name (`vitest.hostrun.ts`), and they run in a proof run the lead
starts (`gh workflow run scheduled.yaml --ref <branch> -f integration=kalfa/github/src/GitHubLive.integration.test.ts`)
and on main's full run. Every behavior is proven first on the stand-in; I3 is the thin check that the real GitHub
refuses as the stand-in does, and I4 is the one real App call. I4 skips without the key, so in CI it always skips; its
one real run is the owner's command (Doubts, item 1), which on the Mac waits for the lead's read of the command and the
owner's yes.

[secrets]: the App token, its signature and the signed bytes are each a value that must show nowhere. A9 holds every
output: each error's renderings, every span, every log line and every URL the stand-in saw.

| Law | Kind (lint, type or test?) | Generator | Plant | Where |
|---|---|---|---|---|
| A1, the JWT: for `appIds`, `clocks` and `keys`, `appLogin(key, appId)` over the real Secrets and the memory store gives a `Redacted` whose value is three unpadded base64url parts; the first decodes to exactly `{"alg":"RS256","typ":"JWT"}`; the second to exactly `{ iat, exp, iss }` with `iat` the clock's whole seconds less 60, `exp` those plus 540 and `iss` the App id as given, as text; the third verifies with WebCrypto against the public key of the version the store holds now over the UTF-8 of the first two parts and the dot; the recorder holds exactly one `Signed` fact with the key's name and that version. 100 runs | test | Effect Arbitrary: appIds | write `iss` as a number: (a)'s client id fails to write, red; build the claims by joining text, not `JSON.stringify`: (a)'s quote breaks the JSON, red; read `Date.now()` in place of `Clock`: (b) red; round `now` in place of flooring it: (b)'s milliseconds red; give `exp` as now + 600: red; pad the base64url: red; sign the claims part alone: the verify is red; keep the key read at the first sign: (c)'s version 2 verifies against the wrong key, red | kalfa/github/src/App.test.ts |
| A2, a sign that fails gives its own error: for `keyFailures`, `appLogin` fails with exactly the error the sign gave (`SecretMissing` with its reason, `SecretsUnavailable`, or the guard's `Refused`), never a defect and never a token; nothing is recorded. 100 runs | test | Effect Arbitrary: keyFailures | map every failure to one `SecretMissing`: (d)'s `Refused` is lost, red; `Effect.orDie` the sign: (d) dies, red | kalfa/github/src/App.test.ts |
| A3, only an RSA key signs: for `forcedKeys`, `appLogin` dies with a defect that names the key's name, before any sign: the memory store's sign is never called and the recorder is empty; a `Login.App` with that key stops the Layer's build with the same defect and the stand-in saw no request. 100 runs | test | Effect Arbitrary: forcedKeys | delete the algorithm check: (e)'s Ed25519 sign reaches Secrets and is recorded, red; check after the sign: (e) is recorded, red | kalfa/github/src/App.test.ts |
| A4, the start check: for `startAnswers`, building `GitHubLive.layer` with an App login sends exactly one request, `GET /app` with the first App token, and builds only on the 200; on each other answer, and on each failing sign of (d), the build fails with `GitHubError` whose `operation` is `GET /app` and whose reason is `LoginFailed { login: "app" }`, its cause the `GitHubError` `call` gave or the sign's own error; a built Layer's first call sends the start's token and signs nothing more. 100 runs | test | Effect Arbitrary: startAnswers | skip the start check: (f)'s 401 builds, red; fail only on a 401: (f)'s 404 builds, red; pass a 5xx as "GitHub is down, start anyway": (f)'s 503 builds, red; map the failure to `Unavailable`: (f)'s reason is not `LoginFailed`, red; sign a second token for the first call: two `Signed` facts, red | kalfa/github/src/App.test.ts |
| A5, who each route is sent as: for `routes` under an App login, a `"login"` route and an `"app"` route each go with `authorization: Bearer <the current App token>` and a `"none"` route goes with no `authorization`; for `tokenLogins`, a `"login"` route goes with the plain token and an `"app"` route fails with `GitHubError` naming its route, reason `LoginFailed { login: "app" }`, and the stand-in saw nothing. 100 runs | test | Effect Arbitrary: routes | send no token on an `"app"` route: (g) red; send the plain token on an `"app"` route under a token login: (h) reaches the stand-in, red; send the App token on a `"none"` route: (g) red | kalfa/github/src/App.test.ts |
| A6, one token is reused, then made again: for `ages`, a call made under 8 minutes after the token was signed sends the same token and records nothing; at 8 minutes or more a new token is signed (a second `Signed` fact) with the clock's new `iat`, and every later call sends it; calls started at once on an expired cache sign exactly once and all send the same token. 100 runs | test | Effect Arbitrary: ages | sign on every call: (i)'s 1 s call records a second fact, red; cache forever: (i)'s 9 min call sends the old token, red; keep the token 10 minutes: (i)'s 9 min call sends an expired token, red; guard the cache with a plain get-then-set: (i)'s calls at once sign more than once, red | kalfa/github/src/App.test.ts |
| A7, a later failure fails the call and is not kept: for `laterFailures`, the call after the cache ran out fails with `GitHubError` naming that call's route, reason `LoginFailed { login: "app" }` with the sign's own error as its cause, and the stand-in saw nothing for it; once the store answers again, the next call signs and is sent. 100 runs | test | Effect Arbitrary: laterFailures | keep a failure in the cache: (l)'s recovered call still fails, red; send the request with the old token when the sign fails: (l) reaches the stand-in, red | kalfa/github/src/App.test.ts |
| A8, an `"app"` route takes no token of the call's: for `forcedTokens`, the call dies with a defect naming the route and holding no part of the token, and the stand-in saw nothing. 100 runs | test | Effect Arbitrary: forcedTokens | keep the check for `"none"` routes only: (k) is sent with the call's token, red; write the token into the defect: (k)'s token shows, red | kalfa/github/src/App.test.ts |
| A9, nothing shows the App token or the signed bytes: for `markers`, over the flows of A1, A4, A5, A6 and A7 under the recording tracer and logger from `GitHubLive.test-support.ts`, no span name, attribute or event, no log line, no URL the stand-in saw, and no rendering of any error (`String`, `JSON.stringify`, `Cause.pretty` of the failure, `Schema.toCodecJson` of `GitHubError`) holds the marker, the token, its signature part or its signed-bytes part, written or base64url-decoded; the only place the token is, is the stand-in's `authorization` header. 100 runs | test | Effect Arbitrary: markers | annotate `github.app-login` with the claims: (j)'s marker in the App id shows, red; put the token in `LoginFailed`'s cause on a failed start: (f)'s 401 run shows it, red; log the token at debug: red; put the request's headers in `Unavailable`'s cause: (f)'s no-answer run shows it, red | kalfa/github/src/App.test.ts |
| T22, the type of `auth: "app"`: `GitHub.route("GET /app", { auth: "app" })` is a `Route` whose auth is `"app"`; `call` on it does not compile with `{ token }`; options typed `{ auth: "app" } \| { auth: "none" }` give `"app" \| "none"`; options with `auth?: "app"` give `"app" \| "login"`; `auth: "login"` written out does not compile, as today; `auth` typed `string` does not compile; `GitHubTest.answer` and `GitHub.pages` take an `"app"` GET as they take a `"login"` one. A8 is the run-time guard for a cast past these | type | type | widen `Settings.auth` to `string`: the `string` line compiles, red; keep `CallOptions` checking only `"none"`: the token line compiles, red; leave `"app"` out of `AnyRoute`'s auth: the fake's line fails, red | kalfa/github/src/GitHub.types.test.ts |
| T23, the types of the App login: `new Login.App({ appId, key })` with a key from `SigningKey.given(..., { sign: MayAppSign })` makes `GitHubLive.layer` a `Layer<GitHub, GitHubError, HttpClient \| Secrets \| MayAppSign>`; with a key typed `SigningKey.Any<Signature.RsaPkcs1v15, Permissions, Refused>` its needs are `HttpClient \| Secrets \| Permissions`; providing all but the proof key leaves it in the needs; a `Token` login keeps `Layer<GitHub, never, HttpClient>` (T19); `appLogin` is exactly `Effect<Redacted<string>, SecretMissing \| SecretsUnavailable \| E, R \| Secrets>` for each of the two keys; the ways a key can be typed, each its own line: an Ed25519 key does not compile, a key typed `SigningKey.Any<Signature.Algorithm, R, E>` does not compile, an App id typed `number` does not compile, a key from `SigningKey.make` (generated) compiles. A3 is the run-time guard for a cast past these | type | type | type `App`'s key as `SigningKey.Any<Signature.Algorithm, any, any>`: the Ed25519 line compiles, red; drop `Login.Needs` from the Layer's needs: the proof-key line fails, red; give a `Token` login `GitHubError` as its failure: T19's `never` line fails, red | kalfa/github/src/GitHubLive.types.test.ts |
| P1, widened: the manifest's dependencies are exactly `@kalfa/config` and `@kalfa/secrets`, each `workspace:*`; no other package of this repository is named | test | scenario: the package's own manifest at head | leave `@kalfa/secrets` in `devDependencies` only: red | kalfa/github/src/Package.test.ts |
| L7, the package imports Secrets' root for types only: in `kalfa/github/src/**` product files, `import type { ... } from "@kalfa/secrets"` passes the lint; a value import from `@kalfa/secrets`, any import from `@kalfa/secrets/memory` or another subpath, and a type import of another kalfa package (`@kalfa/ledger`) are each an error with the package override's message; `Settings.ts` still refuses `@kalfa/secrets` | lint | lint | drop `allowTypeImports` from the new group: the type import is an error, red; write the exemption as a `!@kalfa/secrets` in the `@kalfa/**` group: a value import passes, red | .oxlintrc.json |
| L8, the layer rows: `kalfa-github` sits at layer 3 and imports `kalfa-config` and `kalfa-secrets`, in `layer-rules.json` and `boundary-rules.json`, and `oxlint-plugins/layers.test.ts` pins `"kalfa-github": 3` with its reason | test | scenario: the rule files at head | leave `kalfa-github` at layer 2: its import of `kalfa-secrets` (2) is refused, red | oxlint-plugins/layers.test.ts |
| I3, the real GitHub refuses a wrong key and a wrong App id as the stand-in does: over the real `FetchHttpClient.layer` and the memory store, a throwaway RSA key made in the test with our App's id builds nothing: the Layer fails with `LoginFailed { login: "app" }` whose cause is a `ClientError` 401 with the message `A JSON web token could not be decoded`; the same key with App id `999999999999` fails with a `ClientError` 404, `Integration not found`. It skips with I1's plain reason only when GitHub answers the rate limit's message. No key or secret is needed | test | vector: the two answers GitHub gave on 2026-11-29 to a throwaway key, quoted in Doubts, item 1 | skip the start check: the Layer builds, red; send the JWT without its signature part: GitHub's answer changes from the 401 message, red | kalfa/github/src/GitHubLive.integration.test.ts |
| I4, one `GET /app` as our App: when `KALFA_GITHUB_APP_KEY` (PEM text, or its base64 as `botpush.mjs` reads it) and `KALFA_GITHUB_APP_ID` are set, the key is read into the memory store, `GitHubLive.layer` with `Login.App` builds (the start check passed), and `GitHub.call` of `GET /app` declared `auth: "app"` gives an `id` (or `client_id`) equal to the App id and a non-empty `slug`; the test prints the `id` and the `slug` and nothing else; without both variables it skips, saying no App key is in this environment | test | vector: our App's record on api.github.com, read once by the owner's command | write the claims with `exp` 700 s ahead: GitHub answers 401, red; send a `"login"` route with no token under the App login: 401, red | kalfa/github/src/GitHubLive.integration.test.ts |

## What fact is lost if it is not recorded now

Each App token signed leaves one `Signed` fact in Secrets' recorder (the name, the store, the version), which Secrets
already writes. Nothing more is needed now: the token is a value and is never recorded, and how often a process signed
is the count of those facts. The start check's `github.call` span records that the App login was checked at start.

## Files

| File | Owner | Product lines expected | Change |
|---|---|---|---|
| kalfa/github/src/Login.ts | build | 60 | `App`, `Login` as `Token \| App`, `Needs`, `Failure`, `appLogin` with its span and algorithm check, doc blocks |
| kalfa/github/src/GitHub.ts | build | 35 | `LoginFailed` in the reason union; `Auth.App`; `Route`'s auth widened to `"app"` in every type that names it; `CallOptions` takes a token only on a `"login"` route; `prepare`'s token check widened and its `"app"` case |
| kalfa/github/src/internal/Check.ts | build | 4 | `Settings.auth` is `"none" \| "app"` |
| kalfa/github/src/GitHubLive.ts | build | 60 | `layer` generic in the login; the cached App token; the token of each `Auth`; `LoginFailed` for a sign that fails and for an `"app"` route under a token login; the start check through `call` |
| kalfa/github/src/TestGitHub.ts | build | 2 | the auth type widened where the fake names it; no new behavior |
| kalfa/github/README.md | build | docs | a "Log in as the App" section: `Login.App`, `appLogin`, the claims, the 8-minute reuse, `auth: "app"` and who each route is sent as, the start check and `LoginFailed`, what never shows the token; "Only a plain token for now" goes; I3's answers and I4's result once run |
| kalfa/github/package.json | tests | tests | `dependencies` gains `"@kalfa/secrets": "workspace:*"` |
| pnpm-lock.yaml | tests | tests | the `kalfa/github` importer's new link, written by one `pnpm install --offline` |
| .oxlintrc.json | tests | tests | L7: in the package override, `@kalfa/secrets` taken out of the `@kalfa/**` group by listing the kalfa packages by name shape (as the octokit groups are), and a new group for `@kalfa/secrets` with `allowTypeImports: true`; `@kalfa/secrets/*` refused; `Settings.ts`'s override unchanged |
| layer-rules.json | tests | tests | L8: `kalfa-github` at layer 3, importing `kalfa-config` and `kalfa-secrets` |
| boundary-rules.json | tests | tests | L8: `kalfa-github` imports `kalfa-secrets` too |
| oxlint-plugins/layers.test.ts | tests | tests | L8: `"kalfa-github": 3`, with the reason that it imports kalfa-secrets (2) for the App login's types |
| kalfa/github/src/App.test-support.ts | tests | tests | new: the generators above, the two throwaway RSA keys, `MayAppSign`, the test guard and its `Refused`, the memory Secrets world, JWT decoding and checking |
| kalfa/github/src/App.test.ts | tests | tests | new: A1 to A9 |
| kalfa/github/src/GitHub.types.test.ts | tests | tests | T22 |
| kalfa/github/src/GitHubLive.types.test.ts | tests | tests | T23 beside T19 |
| kalfa/github/src/GitHubLive.test-support.ts | tests | tests | read for the stand-in `fetch`, the recording tracer and logger; widened only if a helper must be exported |
| kalfa/github/src/GitHub.test-support.ts | tests | tests | read for the routes and `observed`; widened only if A5 needs an `"app"` route made there |
| kalfa/github/src/Octokit.test-support.ts | tests | tests | the route text `GET /app` |
| kalfa/github/src/Package.test.ts | tests | tests | P1 widened |
| kalfa/github/src/GitHubLive.integration.test.ts | tests | tests | I3 and I4, beside I1 and I2 |

No new setting, no decision, no glossary file.

## Existing tools

- `Login.appLogin` in `kalfa/github/src/Login.ts`: searched Effect 4.1.3 for a JWT writer (`effect/encoding` has
  `Base64Url` and no JWT; `effect/crypto` signs, but the key's `sign` is Secrets', and the client must not touch crypto);
  searched npm (`jose`, `jsonwebtoken`, `@octokit/auth-app`, `universal-github-app-jwt`): each signs with a key it holds
  itself, and the ticket says the key's `sign` signs, so none fits. The JWT is two `JSON.stringify` calls and three
  `Base64Url.encode` calls.
- The App token cache in `kalfa/github/src/GitHubLive.ts`: searched Effect's `cachedWithTTL`, `cachedInvalidateWithTTL`,
  `Cache` and `ScopedCache`. `cachedWithTTL` with a function of the `Exit` fits: it shares one run among callers and keeps
  a failure for nothing. Used.
- `LoginFailed` and `Auth.App` in `kalfa/github/src/GitHub.ts`: the protocol ticket's names; the class follows
  `Unavailable`'s shape.
- The start check route: `GitHub.route` and `GitHub.call`, the package's own.
- The test keys: `node:crypto`'s `generateKeyPairSync` and Secrets' `Signer.layer` `read`, as
  Secrets' own signer test support makes its throwaway keys.

## Calls taken

- **The claims are `{ iat: now - 60, exp: now + 540, iss: appId }`, the header `{"alg":"RS256","typ":"JWT"}`, 90%.**
  The lead tooling sends exactly these to GitHub every day, and they sit inside GitHub's 10-minute cap with a minute of
  drift each way. Is it a setting? No: GitHub sets the cap, and a setting would let a value past it.
- **The token is reused for 8 minutes, and a failure is not kept, 85%.** A token per call would write a `Signed` fact
  per call and sign hundreds of times an hour; 8 minutes leaves a minute before `exp`. Is it a setting? No, for the
  same reason as the claims.
- **`appId` is a string, sent as text in `iss`, 85%.** The protocol's sketch types it `string`; GitHub takes the App id
  or the client id there (from memory, not fetched), and I4 shows the real answer for the App id.
- **The start check is one `GET /app` through `call` itself, and any failure stops the start, 85%.** Ruling 12 says a
  wrong key stops the start and pays with no start while GitHub is down. Through `call`, the check has its span, its
  reading and its errors with no second path. The App record is not read: GitHub already checks the key against the
  App id (I3's 401 and 404).
- **The Layer fails with `GitHubError` and the key's own errors go inside `LoginFailed`'s cause, 80%.** The
  protocol's sketch types the Layer `Layer<GitHub, GitHubError, HttpClient | Needs<Login>>`, and `send` fails only with
  `GitHubError | RateLimited`, so a later sign's failure must be a `GitHubError` too. `appLogin` alone keeps the key's
  errors typed, as the ticket asks. The ticket's "errors show in the Layer's needs" is read as: the guard's needs show in
  the Layer's needs, and its refusal reaches the caller as the cause.
- **`LoginFailed`'s `login` is the literal `"app"` alone for now, 85%.** `"installation"` and `"user"` come with their
  tickets; adding a literal is a widening.
- **Under an App login, a `"login"` route is sent with the App token, 85%.** The login is the App, and an App token is
  what GitHub takes as the App. When an installation login comes, `"login"` routes take its token and `"app"` routes
  still take the App's: that is why `"app"` is its own value.
- **An `"app"` route takes no call token, typed and checked at run time, 80%.** It is sent as the App; a handed-in token
  would make it something else. Today's `"none"` check is widened to cover it.
- **An `"app"` route under a token login fails as `LoginFailed`, 75%.** At the top, item 2.
- **The algorithm check dies before the sign, 85%.** The types already refuse an Ed25519 key; a cast past them would
  send an EdDSA signature under `RS256`, which GitHub refuses with a 401 that hides the cause.
- **`appLogin` lives in `Login.ts`, reached as `GitHub.Login.appLogin`, 80%.** The protocol's entry-point table puts
  `Login` in the root; the root's own names stay `route`, `call`, `pages` and the service.
- **`@kalfa/secrets` is a `dependency`, imported for types only, 85%.** `@kalfa/config` is one already; an app that
  passes a Secrets key must see the same package. The lint holds the imports to types (L7).
- **The laws go in a new `App.test.ts`, 80%.** `GitHubLive.test.ts` is 1,164 lines; the App laws share its helpers
  through `GitHubLive.test-support.ts`.
- **No glossary entry, 90%.** GitHub is not a context; every new word is GitHub's or a code name (New names).

## Validation

- The build agent's laws commit: `App.test.ts` and `Package.test.ts` by path, one at a time, each red (a missing
  export or a failed assertion), and `oxlint-plugins/layers.test.ts` red on layer 2. T22 and T23 are read by the lead's
  type check at the end. The laptop refuses `GitHubLive.integration.test.ts`; nobody runs it there by accident.
- The product commit: the same files by path, green; `GitHubLive.test.ts`, `GitHub.test.ts`, `Pages.test.ts` and
  `TestGitHub.test.ts` by path too, since `Route`'s auth and `GitHubLive.layer`'s type change; then `pnpm format` and
  `pnpm lint`.
- The lead runs the type check once, and starts the proof run that names
  `kalfa/github/src/GitHubLive.integration.test.ts`: I1, I2 and I3 run, I4 skips with its reason. The pull request quotes
  the run.
- I4's one real run is the owner's command on the Mac (Doubts, item 1), after the lead reads it; the pull request
  quotes the `id`, the `slug` and the pass line.

## Size

1. The one pull request, the App login: 161 lines (`Login.ts` 60, `GitHubLive.ts` 60, `GitHub.ts` 35, `Check.ts` 4,
   `TestGitHub.ts` 2), plus A1 to A9, T22, T23, P1, L7, L8, I3, I4 and the README.
2. Not code: the owner's one run of I4 on the Mac, and the line it adds to the pull request. 0 lines.

About 4 agent hours, 75% sure. The doubt is the generic `Login.App` class and `Needs` through `Layer.effect`'s
context, which may take a second try to type cleanly. Budget from 1944 to 1946's measured basis, about $10 a step for
plain Effect code, more here for the type work: the build step (laws and product, one agent) about $20, the review
$10, one likely send-back $10.

Estimate: 3 steps, $40

## New names

- `Login.App`, `appLogin`, `LoginFailed`, `auth: "app"`: the protocol ticket's (1753) and this ticket's names.
- `github.app-login`: a span, `<package>.<call>` by decision 0063.
- `Needs`, `Failure`, `StartCheck`, `MayAppSign`, `Refused`: code names inside the package and its tests.
- App, App id, client id, JWT, `iat`, `exp`, `iss`, RS256: GitHub's and RFC 7519's words.
- `KALFA_GITHUB_APP_KEY`, `KALFA_GITHUB_APP_ID`: the two variables I4 reads; test inputs, not settings.

No new domain word, so no glossary entry.

## Records

- No `GLOSSARY.md` (above), no pattern doc and no decision. Each call above is cheap to change before callers exist.
- The README records the claims, the reuse window, who each route is sent as, the start check, and I3's and I4's
  answers.
- This plan keeps GitHub's two real refusals of a throwaway key (401 and 404, 2026-11-29), which I3 pins.

## What this cannot tell us

- Whether our App's key really logs in through this code: only I4 shows it, and it has not run. Until the owner's run,
  the only real proof is that GitHub refuses a wrong key and a wrong App id as expected (I3).
- GitHub's docs on the JWT were not fetched (the session's network refused them); the claims rest on the lead
  tooling's daily use and on memory of the docs.
- What a clock far off GitHub's does: a JWT whose `iat` is ahead of GitHub's clock is refused with a 401. The start check
  would show it as `LoginFailed`; a later 401 mid-run is not retried with a fresh token here.
- Whether `cachedWithTTL`'s clock and `TestClock` agree in every case; A6 reads it, and nothing else does.
- How installation tokens, the next login, will share the App token. This slice keeps the App token inside the live
  Layer; the installation ticket may lift it out.
- Nothing was type-checked while planning.

## Open questions

- Should the real `GET /app` with our App's key run from the owner's Mac (one command, above), or should the key go into
  a GitHub Actions environment with a required reviewer so CI can run it? Lean: the owner's Mac, 80%, because decision
  0077 keeps long-lived keys out of the repository's settings and a branch's proof run runs that branch's own workflow.
  Only the owner can run the command or add the secret, so the pull request's last criterion waits for him.

## Findings

- Secrets has no helper that pipes an app's guard onto a signing key's `sign` and gives back a `SigningKey.Any`, and
  Permissions has no guard yet (`kalfa/permissions/src/index.ts`: "Checking a permission and guarding a step come in the
  next slice"). Until then an app satisfies the proof key with a Layer of it, or wraps `sign` by hand, which T23 types.
  Not a fix here: the ticket asks for the key's needs to show, and they do.
