# Plan: `Login.Injected`, a login that sends no Authorization header (ticket 3217)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3217. Decided design:
https://github.com/kamp-us/tea-fabrika/issues/3185#issuecomment-7403314885. Map:
https://github.com/kamp-us/tea-fabrika/issues/3179, order: https://github.com/kamp-us/tea-fabrika/issues/3193#issuecomment-7405064555
(step 2, startable now). Version: today's tooling, `kalfa/github` only, no `next/` file. Checked against main at `cd6b1d751`.
Installed: effect 4.1.3 (patched), `@octokit/auth-app` 8.3.1 (`pnpm-lock.yaml`). Nothing here depends on ticket 3197 (effect
4.2): the plan uses only `Data.TaggedClass`, `HttpClient.mapRequest` and `HttpClientRequest.setHeader`, which 4.1.3 has and 4.2
keeps. One pull request; it says `Closes #3217`.

```ts
// Today (kalfa/github/src/Login.ts): the only way through a proxy that adds the credential is a dummy token it overwrites.
export type Login = Token | App | Installation;

// After. A fourth login, with nothing in it.
export class Injected extends Data.TaggedClass("Injected") {}
export type Login = Token | Injected | App | Installation;

const live = GitHubLive.layer({ login: new GitHub.Login.Injected(), settings }); // Layer<GitHub, never, HttpClient>
```

## The answer

- **Call 1, 95%: `Injected` is a `Data.TaggedClass` with no fields, built `new GitHub.Login.Injected()`.** As `Token` is a
  `Data.TaggedClass` (no Schema: nothing to check at build). effect 4.1.3's `Data.TaggedClass` types an empty field set as
  `VoidIfEmpty`, so the constructor takes no argument, and a `{ token }` handed to it is a compile error. That pins the decision's
  "no dummy token" in the type.
- **Call 2, 95%: under `Injected` a `login` request goes to the wire as `GitHub.Auth.None()`.** The wire already carries only
  `Token | None` (`Sent` in `internal/login.ts`), and the live send adds no header for `None` (`GitHubLive.ts`, `token ===
  undefined`). So the whole change in the sender is one case: `(_, send) => send(GitHub.Auth.None())`. GraphQL goes through the
  same `sending`, so it follows. `auth: "none"` routes and a call's own `token` already pass through `sending` untouched
  (`Token: authorized, None: authorized`), so they stay as they are with no new code.
- **Call 3, 90%: an `auth: "app"` route dies under `Injected` with its own message.** Same shape as `Token` today, a defect
  before anything is sent: `` `${operation} is declared auth: "app", and Login.Injected sends no token, so it cannot sign as the
  App` ``. Naming `Login.Injected` tells the developer which line of theirs to look at. `withToken` and the new `withInjected` share
  one small helper for the die. The 10% doubt: the ticket says "a message saying this login cannot sign as the App"; this text says
  that, and names the login.
- **Call 4, 95%: `Failure<L>` gives `never` for `Injected`.** `L extends Login.Token | Login.Injected ? never : ...`, so
  `GitHubLive.layer({ login: new Login.Injected(), settings })` is `Layer<GitHub, never, HttpClient>`, as for `Token`. The
  conditional still spreads over a union, so `layer<Login.Login>` keeps `GitHubError | RateLimited` (T19's last line).
- **Call 5, 85%: the Changesets note is written now, at `.changeset/kalfa-github-login-injected.md`, as `"@kalfa/github": minor`,
  though Changesets is not set up yet.** Ticket 3198 sets it up and is blocked on 3199, so it may land after this one. The file is
  the standard format, nothing reads it until then, and no check here reads `.changeset/` (`lint-prose` reads `.kalfa/` records,
  oxfmt formats no Markdown here). `minor`: a new export on a `0.x` package. The 15% doubt: the lead may prefer to hold the note
  until 3198 lands; then this item drops and nothing else moves.
- **Call 6, 80%: the how-to's code is pinned by a law that runs the same lines (H17), not by a check that compares texts.** The
  package has no tool that compiles a Markdown block, and adding one is custom tooling (2602). The laws-and-build agent writes H17
  first and copies its two layers into the page, renaming only the test's stand-ins. The doubt: the page can drift from the law
  later. Ticket 3211 (the package's docs) is the place to decide whether doc samples get compiled.
- **The how-to page names no repo, issue or `.kalfa/` path.** Package law P2 (`src/Package.test.ts`) reads every file git lists in
  the package and fails on the repo's name in any case, so it covers the new page with no change.

## How others do it

- **Elm and Erlang/OTP.** Neither HTTP client has a login. Elm's `Http.request` takes `headers : List Header`, and Erlang's
  `httpc:request/4` takes the headers in its `Request` tuple: a credential is one header the caller's code adds
  (https://package.elm-lang.org/packages/elm/http/latest/Http#request, https://www.erlang.org/doc/apps/inets/httpc.html). That is
  the shape here: the credential is a header added by the layer that owns it, and kalfa adds none.
- **Octokit.** `@octokit/auth-unauthenticated` is Octokit's "strategy for explicitly unauthenticated Octokit instances", for an
  Octokit whose default strategy must be switched off; it takes a required `reason` that it puts in the error of a request that
  failed for want of a login (https://github.com/octokit/auth-unauthenticated.js). So Octokit names "send no credential" as a
  strategy of its own, beside the token and App strategies, as `Login.Injected` sits beside `Token`, `App` and `Installation`. It
  is not installed here and not needed: kalfa's login is its own `sending`, and the no-header case is the `None` it already sends.
- **Effect.** `HttpClient.mapRequest` "appends a transformation of the request object before sending it", and
  `HttpClientRequest.setHeader` "sets a single request header, replacing any existing value" (effect 4.1.3,
  `src/http/HttpClient.ts` line 941, `src/http/HttpClientRequest.ts` line 366). That is how the app sets the person header, and the
  repo already does the same (`packages/fabrika/src/host/keys-github.ts` line 193).
- **Read in effect 4.1.3, `HttpClient.followRedirects` (`src/http/HttpClient.ts` lines 2936 to 3004).** It runs the inner client's
  `preprocess` once, then sends each hop with the headers it already has, and on a hop to another origin it drops only
  `authorization`, `proxy-authorization` and `cookie`. So a header the app's client sets (the person header) rides on every hop,
  another host's included. The how-to says so, and tells the app's proxy to drop it before a request leaves for any host but
  GitHub's.

## The shape

```ts
// kalfa/github/src/Login.ts (the module comment and the union's comment name the fourth login)
/**
 * No token at all: the app's own HTTP client, such as one that goes through an outbound proxy, adds the credential. Nothing
 * checks it when the Layer is built. A request goes with no `Authorization` header, unless a call brings its own token.
 *
 * @category models
 */
export class Injected extends Data.TaggedClass("Injected") {}

export type Login = Token | Injected | App | Installation;
```

```ts
// kalfa/github/src/internal/login.ts (sketch)
export type Failure<L extends Login.Login> = L extends Login.Token | Login.Injected
  ? never
  : GitHub.GitHubError | GitHub.RateLimited;

/** An `auth: "app"` route on a login that holds no App key: a mistake in the code, so the call dies naming the route. */
const cannotSign = (login: string) => (operation: string) =>
  Effect.die(`${operation} is declared auth: "app", and ${login}, so it cannot sign as the App`);

const withToken = (login: Login.Token, wire: Wire) =>
  serviceFor(
    wire,
    (_, send) => send(GitHub.Auth.Token({ token: login.token })),
    cannotSign("a plain token"),
  );

/** No token: each `login` request goes with nobody, and the HTTP client under the wire adds the credential. */
const withInjected = (wire: Wire) =>
  serviceFor(
    wire,
    (_, send) => send(GitHub.Auth.None()),
    cannotSign("Login.Injected sends no token"),
  );

const loggedIn = (login: Login.Login, wire: Wire) => {
  switch (login._tag) {
    case "Token":
      return Effect.succeed(withToken(login, wire));
    case "Injected":
      return Effect.succeed(withInjected(wire));
    case "App":
    case "Installation":
      return withApp(login, wire);
  }
};
// The SAFETY line on `logIn` says: a Token or an Injected login is `Effect.succeed`.
```

`withToken`'s message must stay word for word what it is today (`a plain token cannot sign as the App`): L8 and codehost read
nothing of it but the route, yet the README quotes the sense. The helper above keeps it.

The how-to, `kalfa/github/docs/how-to/call-github-through-a-proxy.md`, titled "How to call GitHub through a proxy that adds the
credential". A sketch of its code (the law H17 holds the real lines; `x-acting-for` is a stand-in for the proxy's own header):

```ts
const login = new GitHub.Login.Injected();

// Calls made while a person is signed in: the proxy adds that person's credential.
const signedIn = GitHubLive.layer({ login, settings }).pipe(Layer.provide(FetchHttpClient.layer));

// A background job that acts for one person: its own HTTP client names that person to the proxy.
const actingFor = (person: string) =>
  GitHubLive.layer({ login, settings }).pipe(
    Layer.provide(
      Layer.effect(
        HttpClient.HttpClient,
        Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          return http.pipe(
            HttpClient.mapRequest(HttpClientRequest.setHeader("x-acting-for", person)),
          );
        }),
      ),
    ),
    Layer.provide(FetchHttpClient.layer),
  );
```

The inner client is read as `keys-github.ts` reads it. The page holds, in this order: when to use
it (one sentence); the signed-in layer; the background layer; "a signed-in call never carries the person header, since it never
gets that layer"; what still sends a header (a call's own `token` goes as `Bearer`); what dies (`auth: "app"` routes); the redirect
note above; and how to test it (`GitHubTest.httpClient` under either layer: `sent()` shows `auth: None` for every login request).
It links to the README for the rest. No page index: ticket 3211 lays out `docs/`.

## One value, traced

An alarm job acts for person `p_42` and calls `GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } })` over
`actingFor("p_42")`.

1. `call` builds a `Request` with `auth: Auth.Login()` (the route is a plain login route, no per-call token).
2. The live Layer's `send` wraps it in `limit.sending`, then the login's service: `sending` matches `Login` and calls
   `withInjected`'s `asLogin`, which sends it with `Auth.None()`.
3. The live `send` reads `request.auth._tag === "None"`, so `token` is `undefined`: no `token68` check, no `bearerToken`. It builds
   `GET /repos/o/r` with `accept`, `x-github-api-version` and `user-agent` only.
4. `client` is the app's HTTP client with `prependUrl` and `followRedirects` on it. Its `preprocess` runs the app's `setHeader`
   (`x-acting-for: p_42`), then `prependUrl`. `fetch` goes to the proxy with no `authorization` and with `x-acting-for: p_42`.
5. The proxy adds `p_42`'s credential and sends it on. GitHub answers 200; `limit.pass` hands back the `Reply`; `call` decodes it.
6. The same job calls `FindInstallation` (`auth: "app"`): `sending` matches `App`, `withInjected`'s `asApp` dies with
   `GET /repos/{owner}/{repo}/installation is declared auth: "app", and Login.Injected sends no token, so it cannot sign as the
   App`. Nothing reached step 3.

## Laws

| Id           | Kind                                   | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Inputs                                                     | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                                    |
| ------------ | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L8, widened  | test, `src/Login.test.ts`              | Under `Injected`, an `auth: "app"` route dies, names the route, says `Login.Injected` and `cannot sign as the App`, and the fake wire sees nothing. A per-call token cast past the types onto that route dies the same way, nothing sent (c). The `Token` rows keep their text.                                                                                                                                                                                                                                                                                                                                                                           | (c), the existing `drawn`, 20 runs                         | In `withInjected`, send the app route with `Auth.None()`: the fake sees `FindInstallation`, red. Reuse `withToken`'s `"a plain token"` text for `Injected`: the `Login.Injected` check is red.                                                                                                              |
| H16          | test, `src/GitHubLive.test.ts`         | `Injected` over the real `FetchHttpClient.layer` and the stand-in `fetch`: building the Layer sends nothing and succeeds; every route of (r) but the app route sends exactly one request; the REST login reads, the REST write with a body, the GraphQL query and mutation and the `auth: "none"` route carry no `authorization` header; a per-call good token (t) goes as `Bearer <token>`; a per-call bad token (b) fails as `Undecodable` input, naming no part of it, with nothing sent. The same program over `GitHubTest.httpClient` (h): `sent()` holds `Auth.None()` for every login and `none` request, and `Auth.Token` with the per-call text. | (r), (t), (b), (h); 60 runs                                | Give `withInjected` a dummy token, `send(Auth.Token({ token: Redacted.make("injected") }))`: every login class of (r) and (h) shows `Bearer injected`, red. Map a per-call `Token` to `None` under `Injected`: (t) red. Send `Injected` to `withApp` (by a cast): the build sends `GET /app`, red at build. |
| H17          | test, `src/GitHubLive.test.ts`         | The how-to's two layers. The plain layer: no request of (r) carries the person header or `authorization` (per-call token aside). The acting-for layer, for a drawn person value (p): every request of (r) but the app route, REST and GraphQL both, carries the person header with that exact value; the login and `none` ones carry no `authorization`.                                                                                                                                                                                                                                                                                                  | (r), (p); 60 runs                                          | Send GraphQL through a client the Layer makes for itself (`FetchHttpClient` inside `layer`) in place of the provided `http`: GraphQL rows lose the person header, red. Rebuild each REST request's headers from a fixed list after `preprocess` (drop what the client set): REST rows red.                  |
| T19, widened | type, `src/GitHubLive.types.test.ts`   | `GitHubLive.layer({ login: new GitHub.Login.Injected(), settings })` is `Layer<GitHub, never, HttpClient>`; `Injected` extends `GitHub.Login.Login`; `// @ts-expect-error Injected holds no token` on `new GitHub.Login.Injected({ token: Redacted.make("t") })`.                                                                                                                                                                                                                                                                                                                                                                                         | none: a type law, checked by `tsc`                         | Drop `Login.Injected` from `Failure`'s `never` branch: the `never` line fails. Give `Injected` an optional `token` field: the `@ts-expect-error` is unused, so `tsc` fails.                                                                                                                                 |
| P2           | test, unchanged, `src/Package.test.ts` | The how-to page names no repo or `.kalfa/` path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | the package's files at head (no generator: it reads files) | Link the decision issue in the page: P2 names the page, red.                                                                                                                                                                                                                                                |

No new workerd law (`Login.integration.test.ts`): `Injected` runs no crypto and no auth-app, nothing that differs in a Worker
from Node, and H16 runs the real `FetchHttpClient`. No host-only law.

## Generators

All reuse the package's own test support; the laws-and-build agent adds no new arbitrary but (p).

- **(r)** The route kinds under `Injected`, every run, each built from the draw: `GetRepo` (REST login read), `CreateIssue` (REST
  login write with a JSON body, `src/GitHub.test-support.ts`), `ReadNode` and `AddStar` (GraphQL query and mutation,
  `src/GitHubGraphQL.test-support.ts`), `Zen` (`auth: "none"`), `GetRepo` with a per-call token, and `FindInstallation`
  (`auth: "app"`, `src/Login.test-support.ts`). Named in H16's and H17's plants.
- **(t)** Each good per-call token: `goodTokens(marker, length)` (`src/GitHubLive.test-support.ts`), every form a header carries.
  Reaches the `token68` check and passes it. Named in H16's per-call plant.
- **(b)** Each bad per-call token: `badTokens(marker)`. It reaches the `token68` check under `Injected`, which no login token
  reaches any more. Named in H16 (the check still runs for a call's own token).
- **(h)** The client below: the stand-in `fetch` under `FetchHttpClient.layer`, and `GitHubTest.httpClient`. Named in H16's
  dummy-token plant.
- **(p)** A person value a header carries: a `token68` text from `goodTokens(other, length)`, so every value is a legal header
  value (`word` holds spaces and `\t`, which `Headers` would refuse). Named in H17's plants.
- **(c)** A per-call token cast past the types (`untyped`) onto an `auth: "app"` route. Named in L8's first plant.

Test support changes: `through`'s `Options.as` widens from `App | Installation` to `GitHub.Login.Login`, and `Options` gains
`client?: (http: HttpClient.HttpClient) => HttpClient.HttpClient`, applied by a Layer between `liveLayer` and
`FetchHttpClient.layer` (`src/GitHubLive.wire.test-support.ts`).

## Files

| File                                                      | Change                                                                                                                                                                                                    | Product lines expected   |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `kalfa/github/src/Login.ts`                               | `Injected`, the union, the module and union comments                                                                                                                                                      | 12                       |
| `kalfa/github/src/internal/login.ts`                      | `Failure`, `cannotSign`, `withInjected`, `loggedIn`'s switch, the SAFETY line, the header comment                                                                                                         | 18                       |
| `kalfa/github/src/GitHubLive.ts`                          | the module and `layer` comments name `Injected` beside the plain token                                                                                                                                    | 4                        |
| `kalfa/github/src/GitHub.ts`                              | the `Login` re-export's comment (line 842)                                                                                                                                                                | 2                        |
| `kalfa/github/README.md`                                  | "The login" bullet names `Injected` and links the how-to; "Each request" says no `Authorization` under `Injected`; the `auth: "app"` bullet says it dies under `Injected` too; the live Layer's type line | 8                        |
| `kalfa/github/docs/how-to/call-github-through-a-proxy.md` | new: the how-to                                                                                                                                                                                           | 70                       |
| `.changeset/kalfa-github-login-injected.md`               | new: `"@kalfa/github": minor`, one sentence                                                                                                                                                               | 5                        |
| `kalfa/github/src/Login.test.ts`                          | L8 widened                                                                                                                                                                                                | 0 (about 25 test lines)  |
| `kalfa/github/src/GitHubLive.test.ts`                     | H16, H17                                                                                                                                                                                                  | 0 (about 140 test lines) |
| `kalfa/github/src/GitHubLive.wire.test-support.ts`        | `as` widened, `client` option                                                                                                                                                                             | 0 (about 10 test lines)  |
| `kalfa/github/src/GitHubLive.types.test.ts`               | T19 widened                                                                                                                                                                                               | 0 (about 10 test lines)  |

## Size

1. **The login.** `Login.ts`, `internal/login.ts`, the code comments, and the laws L8, H16, T19 with the test-support change. Lands
   whole: the new login works and is pinned. About 1 agent hour.
2. **The docs.** H17, then the how-to copied from it, the README lines and the Changesets note. Lands whole on top of 1. About 1
   agent hour.

Both slices go in the one pull request. Checks: `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/github`, then
`pnpm format`, `pnpm lint`, and `pnpm check` at the end. Codehost reaches `Login` only through `GitHub.Login`, and nothing there
switches on its tag, so `--affected` reaches codehost's tests with no change expected.

## Glossary

None. GLOSSARY-MAP says GitHub is not a context and `@kalfa/github` speaks GitHub's own words, so no context glossary takes a
term from it. `Login.Injected` is a package export, named in its doc comment. If 3211's docs want a word list, its _Avoid_ words
are: "anonymous" (GitHub's word for a call with no credential at all; here the credential exists, the proxy adds it),
"unauthenticated" (Octokit's, same reason), "proxy login" (kalfa never names the proxy).

## Open questions

None for the owner: each call above only picks how the code does what the decided design says. For the lead: whether to hold
the Changesets note until 3198 lands (call 5).

## What this plan cannot tell us

- No law runs a real outbound proxy: what adds the credential is the app's, outside kalfa. H16 and H17 show what leaves kalfa, and
  no more.
- The person header crossing to another host on a redirect is effect's behavior, read in its source, not tested here; the how-to
  only warns of it.
- Whether codehost's dashboard really never reaches `RepoInstallation` under `Injected` is the decision's claim; this ticket does
  not check codehost.

## Findings

None outside the ticket.
