# @kalfa/github

A client for GitHub's REST API that speaks GitHub's own words. A route is written the way GitHub writes it, as a value,
and the compiler refuses a typo in it: in the route text, in a path parameter, in a query key, in a payload key and in
an answer field.

This package has no area of GitHub in it (no pull requests, no check runs). It holds two things: declaring an operation with
`GitHub.route`, and calling it with `GitHub.call`. A caller declares the operations it needs, with only the fields it reads.
`call` sends through the `GitHub` service, and a program provides one: the live Layer below reaches the real GitHub, and the fake
further down answers a test.

## Declare an operation

```ts
import * as GitHub from "@kalfa/github";
import { Schema } from "effect";

const CheckRun = Schema.Struct({
  id: Schema.Finite,
  name: Schema.String,
  status: Schema.Literals(["queued", "in_progress", "completed"]),
  conclusion: Schema.NullOr(Schema.Literals(["success", "failure", "cancelled"])),
});

export const ListCheckRuns = GitHub.route("GET /repos/{owner}/{repo}/commits/{ref}/check-runs", {
  query: { per_page: Schema.Int },
  success: Schema.Struct({ check_runs: Schema.Array(CheckRun) }),
});
```

`route` takes the route text, then one options object. Each part of it is checked against GitHub's description:

- **The route text** must be one the description has, in its own spelling: the method in capitals, one space, the path
  with its `{name}` parts. `"GET /repos/{owner}/{repo}/commits/{ref}/check-rnus"` does not compile.
- **`query`** is a record of Schemas. Each key must be a query parameter of the route, each value must be one the
  description takes, and a required parameter must be declared, and declared required.
- **`payload`** is the Schema of the request body. It must fit the description's body, and it must name no key the body
  lacks, at any depth. A route whose body is required cannot be declared without one, and a route with no body cannot take
  one. Where the description leaves an object open, such as a workflow dispatch's `inputs`, any key fits below it.
- **`success`** is the Schema of the answer. Every field it names must be a field GitHub sends, at any depth, and every
  value it takes must be one GitHub sends (`null` aside). It does not check a field marked required where the description
  marks it optional, so that is read at run time. A route whose 2xx answers carry no body takes no `success`.
- **`bodiless`** is needed on a route that has a 2xx with no body beside a 2xx with one, such as a workflow dispatch, which
  answers 204 or 200. The list of statuses must be exactly the description's.

- **`body`** says how the answer is read: `"json"` unless declared. A route GitHub answers only in text (`GET /zen`,
  `GET /octocat`, `POST /markdown`, `POST /markdown/raw`) must say `body: "text"`, and so may a route whose media type turns
  a JSON answer into text (a file read with `accept: "application/vnd.github.raw+json"`). A text route's `success` is any
  Schema that starts at a string, and it is read from the raw text with no JSON step: a text that is also JSON stays a text.
- **`auth: "none"`** declares a route that sends no token, however the service is logged in. Such a route takes no `token`
  in `call`.
- **`auth: "app"`** declares a route only the App may call, such as `GET /repos/{owner}/{repo}/installation`: it is sent with
  the App's JWT, whether the service is logged in as the App or as one of its installations. It takes no `token` in `call`
  either, and on a service logged in with a plain token or with `Login.Injected` it dies, naming the route, before anything is
  sent: neither holds a key to sign as the App with.
- **`accept`** is the media type the route asks for, there only when declared.

A path parameter's name comes from the route text, and its type from the description (the run id of a cancel is a
number). `GitHub.apiVersion` is the date of the REST API the types describe.

## Call an operation

```ts
import * as GitHub from "@kalfa/github";
import { Effect } from "effect";

// Effect<{ check_runs: ReadonlyArray<...> }, GitHubError | RateLimited, GitHub.GitHub>
const runs = GitHub.call(ListCheckRuns, {
  params: { owner: "o", repo: "r", ref: "feature/x" },
  query: { per_page: 100 },
});
```

`call` takes a third argument, `{ token }`, a `Redacted` string: the token this one call is sent with, in place of the
service's login. It does not compile on a route that may be `auth: "none"` or `auth: "app"`; a cast that gets one past the types makes the call
die, naming the route and never the token, before anything is sent. The token is never put in the path, the query, a span or an
error.

The input is what the route declared, and nothing else: `params` when the route text has `{name}` parts, `query` when a query
was declared (required when it holds a required key), and `payload` when a payload was declared. A payload is the decoded
type of its Schema. The call gives the decoded success, `void` when no success was declared, or an `Option` of it for a route
that also has a 2xx with no body (a workflow dispatch answers 204 or 200).

- **The path.** Each `{name}` is filled with `encodeURIComponent`, so `feature/x` stays one segment. A name is read only as an
  own key. A missing name, an empty or blank text, `.`, `..`, a number that is not whole and a lone surrogate are refused.
- **What is left out is not sent.** A key whose value is `undefined` is left out of the query and the body, at any depth. An
  explicit `null`, `0`, `false`, `""`, `[]` and `{}` are sent. An `undefined` inside a list, a number JSON cannot hold, and a key
  the Schema lacks are refused.
- **Schemas stay Effects.** Encoding the input and decoding the answer run through Effects, so a Schema that is async or needs
  a service works, and its services show in the call's requirements.
- **The answer.** Fields the caller did not declare are dropped. The body is read as JSON text.

## GraphQL preview

`call` also accepts a native Effect query or mutation without middleware. Declare it with `GitHub.GraphQL.query` or
`GitHub.GraphQL.mutation` and give it a static operation name. Pass the variables directly to `call`, with `{ token }`
if this call should use its own login token. The variables Schema encodes a JSON object before any send, and the result
Schema decodes the `data` object. This is one call, not a paging, subscription, or partial-success API.

The live Layer sends a JSON POST to the configured API address plus `/graphql`. For Enterprise, a terminal `/api/v3`
becomes `/api/graphql`, keeping the origin and any preceding prefix. The POST is not forwarded on a redirect. HTTP rate
limits use the same wait budget as REST. A GraphQL `errors` array fails even with valid `data`, and a limit reported in
an HTTP 200 error body is not retried. Read the ordered `message`, optional `type`, and optional `path` of each error in
`GitHubError.reason`, tagged `GraphQLErrors`. Only a sent mutation may have applied after a 5xx or lost answer.

Both provided Layers support the operation. A hand-built REST-only Layer refuses it before sending. In a test where
`ReadNode` is a declared query, the fake answers with the raw envelope, not the decoded result:

```ts
import * as GitHubTest from "@kalfa/github/test";

const fake = GitHubTest.layer([
  GitHubTest.answer(ReadNode, ({ id }) => ({
    data: {
      node: { id },
    },
  })),
]);
```

The `github.call` span records `graphql.operation.name` and `graphql.operation.type`, with safe HTTP method, status and
wait facts. It does not record the document, variables, response values, or error text.

The build checks the package's test declarations against its pinned GitHub.com schema, offline. It does not validate
consumer documents, check result Schemas against selections, or establish permissions or live behavior. The mock-backed
preview has not been verified by a live GitHub read. The export is Effect's native experimental namespace. The repository's
checker allowance is scoped to this package: it still rejects a downstream constructor call through the re-export as
`experimentalApiUsage` (TS377135). Adoption in other packages is not enabled by this change.

## Read a long list

```ts
import * as GitHub from "@kalfa/github";
import { Schema, Stream } from "effect";

export const ListBranches = GitHub.route("GET /repos/{owner}/{repo}/branches", {
  query: { per_page: Schema.Int },
  success: Schema.Array(Schema.Struct({ name: Schema.String })),
});

// Stream<ReadonlyArray<{ name: string }>, GitHubError | RateLimited, GitHub.GitHub>: one element per page.
const pages = GitHub.pages(ListBranches, { params: { owner: "octocat", repo: "Hello-World" }, query: { per_page: 1 } });

// Flatten it, or take only what you need: a page is asked for only when it is pulled.
const names = pages.pipe(Stream.flatMap(Stream.fromIterable), Stream.map((b) => b.name), Stream.take(10), Stream.runCollect);
```

`pages` takes the same input as `call` and gives a Stream with one element per page, each decoded by the route's `success`.

- **The next page.** After each page the `link` header is read as RFC 8288 writes it. The next request is the same request with
  the query of the `rel="next"` link in place of its own, sent on the route's own path: GitHub writes its links with
  `/repositories/<id>/` in the path, and the token never goes to an address GitHub wrote. No header, or none with a next link,
  ends the stream. The real GitHub serves the link's query on the route's own path (law I2 reads it). A link's key with `[]`
  after it is read as the list under the key without it, so a list query goes out on page 2 as it did on page 1.
- **What fails the stream.** A page that fails, with the error `call` gives for that reply (`RateLimited` as the service gave it);
  a `link` header that cannot be read, or one with two next links; and a next link to a query this stream already sent, which
  would never end. Each header failure is an `Undecodable` answer that names no part of the header, and the page that came with the
  header is given first. A stream never ends as if the list were done when it was not. A stray comma (an empty list element, RFC
  9110 section 5.6.1.2) is skipped, any number of them; a header with no link in it at all fails the stream.
- **Which routes.** Only a GET with a declared `success` and no 2xx without a body compiles, since a write sent once per page would
  repeat it. A route typed over several route names, such as `GitHub.AnyRoute`, does not compile either. The types cannot tell
  which GETs are lists, so any such GET is taken, and a single read is a stream of one page. A route forced past the types dies
  when the stream runs, naming the route, and nothing is sent.
- **The page size is yours.** Declare `per_page` on the route as the other query keys are, and give it. `pages` sets none, so a
  route with no `per_page` sends none. GitHub lowers a size past its limit (100 for most routes) by itself.
- **No cap.** There is no page or item limit and no setting for one: a caller bounds a read with `Stream.take`, and a cap in the
  client would end a long list early and look like its end.
- **The spans.** The stream runs in the span `github.pages`, with `http.request.method` and `kalfa.github.operation`. Each page sent
  is a child span `github.call` with the attributes of a call and `kalfa.github.page`, its place in the list from 1. No link, path or
  value is put in a span.

Not read: how the compare endpoint pages (GitHub sends no link there, so `pages` reads one page), an empty repository's 409 (it
fails the stream as a `ClientError`, as `call` does), and endpoints paged by `since`.

## Errors

A call fails with `GitHubError`, which names the route text in `operation` and holds a `reason`, or with `RateLimited`, which
the `GitHub` service gives.

- `ClientError`: GitHub answered 4xx. It holds the `status`, and a `message`, a `documentationUrl` and `errors` exactly when
  GitHub's body had them, each read on its own, so a field of another kind never hides the others. `errors` is a list of
  objects or texts, or the one text GitHub sometimes sends. A 403 or 429 that GitHub marks as a rate limit is not one: it is
  `RateLimited`.
- `RateLimited`: GitHub said to wait, on a 403 or 429. The live client and the fake read it from the reply. `limit` is
  `secondary` when the message names a "secondary rate", `primary` when `x-ratelimit-remaining` is `0`, and `secondary` again
  for a `retry-after` alone or any 429. `until` is, for primary, `x-ratelimit-reset`, else `retry-after`, else one minute from
  now; for secondary, `retry-after`, else the reset when the limit is spent, else one minute. It is never before the reply.
  `resource` is `x-ratelimit-resource`, there only when GitHub sent one. A 403 that only says "API rate limit exceeded" in its
  message, with no header, stays a `ClientError`. `until` is a diagnostic timestamp, not a deadline on the receiving host.
  The optional `wait` is a duration from the limited reply, including a one-second margin. It takes the later applicable
  advice, using the reply's own `Date` to measure absolute advice. With no valid `Date`, an absolute hint keeps the old
  best-effort wall-clock delay, with a numeric `retry-after` as a minimum when given. Without such a numeric hint, `wait`
  is absent. The live client and the fake send the same request again only if the elapsed time since the first limit,
  measured on the monotonic clock, plus the next delay fits `github.longest-wait`. A wait that would pass it fails at once
  with the last `RateLimited`, with no sleep. Only the limited request is sent again: a page
  of `pages`, never the pages before it. The live client waits above the login, so each resend goes with the login's current
  token (a new one when the old expired while it waited), and a limited token ask during a call is waited out once, as part of
  that call. An App or installation login's own check, when the Layer is built, does not wait: a limit there fails the Layer
  with `RateLimited` at once. The span keeps the limit, its time and its resource of the last limit only. Nothing but a rate
  limit is sent again.
- `ServerError`: GitHub answered 5xx. `mayHaveApplied` is `true` for a write, which GitHub may have carried out before it
  failed, and `false` for a read.
- `Unavailable`: the request got no answer at all. It comes from a live client, never from `call` alone. `mayHaveApplied` is as
  for `ServerError`, and `cause` is the failure under the HTTP client's error.
- `LoginFailed`: the App or installation login failed, when the Layer was built or when a token had to be asked for again.
  `login` is `"app"` or `"installation"`. Its `cause` is `KeyRefused` when the key could not sign (its `message` is
  auth-app's own, which names the format and holds no part of the key), or the token route's own `ClientError`,
  `ServerError`, `Unavailable` or `Undecodable`. A wrong App id or a key of another App is a `ClientError` with status 401,
  as GitHub answers it. An `Undecodable` here keeps its `message` and drops its `cause`, which would hold the token.
  `operation` is the route the check sent at build, and the caller's route at a later call.
- `Undecodable`: the input could not be encoded (`side` is `input`, and nothing was sent; a query value a URL cannot carry, such as a `null` or an object, is one), or the answer could not be read
  (`side` is `answer`: the SchemaError is its `cause`, and a status this client does not read has none). Its `message` says
  the path and what was expected, and holds no value; the `cause` does, so read it as private.

`GitHubError` has no `message` and no `cause`, on purpose: a failed span renders only those, so nothing under `reason`
reaches a trace. It is the one kalfa error that holds an inner failure and does not set it as its cause, so the lint rule that asks a
wrapper for a cause is told, in the lint config and by name, to leave this class alone, with this reason (law C9).

## The span

Each call runs in one span, `github.call`, with `http.request.method`, `kalfa.github.operation` (the route text) and, once a
reply came, `http.response.status_code`. A logged-in call that was sent again also has `kalfa.github.skew`, the whole
seconds GitHub's clock is ahead of ours that the JWT was signed again with, or `kalfa.github.retries`, how many times a 401
was sent again; each is there only when it happened. A rate-limited reply adds its status; a call that gave up on a limit
adds `kalfa.github.limit`, `kalfa.github.until` (the diagnostic timestamp, as ISO text) and `kalfa.github.resource` when GitHub sent
one, all of the last limit; a request that waited
adds `kalfa.github.waits`, how many times, and `kalfa.github.waited`, the ms from its first limit to its last resend. No
path, query, header or value is put in it. The package never logs and never prints.

## Call the real GitHub

`@kalfa/github/live` gives `GitHubLive.layer({ login, settings })`, a `Layer<GitHub, never, HttpClient>` for a plain token or
`Login.Injected` and a `Layer<GitHub, GitHubError | RateLimited, HttpClient>` for an App or an installation login. The app provides the HTTP client,
such as `FetchHttpClient.layer`.

```ts
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import * as GitHubSettings from "@kalfa/github/Settings";
import { SettingGroup } from "@kalfa/config";
import { FetchHttpClient } from "effect/http";
import { Effect, Layer, Redacted } from "effect";

// The app joins GitHub's settings into its own group: github.api-url, github.poll-interval, github.redirects and
// github.longest-wait.
const group = SettingGroup.make("demo", ...GitHubSettings.all);

const live = Layer.unwrap(
  Effect.map(group, (settings) =>
    GitHubLive.layer({ login: new GitHub.Login.Token({ token: Redacted.make(handedIn) }), settings }),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));
```

- **The settings** are checked when the app starts, so a wrong value stops it with its file and line. `github.api-url` is
  `https://`, a host name or an IPv4 address, and an optional port and path, with no user, password, query or fragment
  (default `https://api.github.com`, or `https://<host>/api/v3` for GitHub Enterprise Server). It is one pattern, so the
  editor's JSON Schema checks it exactly; an odd spelling the URL parser would rewrite, as `HTTPS://` or a space around
  it, and a bare IPv6 host stop the start. `github.poll-interval` is a length of time above zero, in `@kalfa/config`'s duration text
  (default `30 seconds`), so zero, a negative one and `Infinity` stop the start. `github.redirects` is how many
  redirects one call follows, 0 to 20 (default 20). `github.longest-wait` is the longest wait: how long one request may wait
  out GitHub's rate limits, in all, before it fails with `RateLimited` (default `15 minutes`; `0 seconds` never waits). It is
  `0 seconds` (a whole zero with any unit) or a length above zero in duration text, so a negative one, `Infinity` and a zero
  written any other way, as `0.4 nanos` or `-0 seconds`, stop the start. The Layer takes only a value that passed, so a
  plain text does not compile.
- **The login** is `GitHub.Login.Token`, `GitHub.Login.Injected`, `GitHub.Login.App` or `GitHub.Login.Installation`. A plain
  token is held as a `Redacted`, and nothing is checked or sent when its Layer is built. `Login.Injected` holds no token: the
  app's own HTTP client adds the credential, such as through an outbound proxy, and nothing is checked or sent when its Layer is
  built ([how to call GitHub through a proxy](./docs/how-to/call-github-through-a-proxy.md)). An App or installation login is
  checked when the Layer is built, below.
- **Each request** goes with `accept` (the route's, else `application/vnd.github+json`), `X-GitHub-Api-Version`
  (`GitHub.apiVersion`), `User-Agent: kalfa-github`, `Authorization: Bearer <token>` unless the route sends nobody or the login
  is `Login.Injected` with no token of the call's own, and a JSON
  body with its content type when it has one. A query list is sent as its key with `[]` after it, once per item
  (`exclude[]=a&exclude[]=b`), as GitHub's description writes it; an empty list sends nothing.
- **A token a header cannot carry** (not RFC 6750's `token68`) fails the call as `Undecodable` input, naming no part of it, before
  anything is sent: Node's `fetch` would put the token in its own error message.
- **A redirect** is followed by the client, never by `fetch`. Once a hop leaves the address's origin (another host, scheme or
  port), no later request carries `authorization`, `proxy-authorization` or `cookie`, even one back on GitHub's origin. A chain
  longer than `github.redirects` ends as `Undecodable` answer naming the 3xx.
- **What never shows the token:** no URL, no span, no log line, no error and no property of one. No client span is made, so no
  span holds a path or a query, and no trace header goes to GitHub. A request that got no answer fails as `Unavailable`, whose
  cause is what `fetch` raised and never the HTTP client's error, which holds the request's headers.

## Log in as the App

`GitHub.Login.App` logs in as the App itself, and `GitHub.Login.Installation` as one installation of it, through GitHub's own
`@octokit/auth-app` (8.3.1, pinned exact). The app fetches the key from wherever it keeps secrets and hands it in as a
`Redacted`: this package reads no file and no store.

```ts
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import { Redacted } from "effect";

// The App: its id from its settings page, and its private key as PKCS#8 PEM text.
const app = new GitHub.Login.App({ appId: 123456, key: Redacted.make(pkcs8Pem) });

// One installation, narrowed to one repository and two permissions. Leave either out, and it is not sent.
const bot = new GitHub.Login.Installation({
  appId: 123456,
  key: Redacted.make(pkcs8Pem),
  installationId: 678,
  repositories: ["hello-world"],
  permissions: { issues: "write", contents: "write" },
});

// Fails with GitHubError { reason: LoginFailed } when GitHub refuses the key or the App id.
const live = GitHubLive.layer({ login: bot, settings });
```

- **The key must be PKCS#8** (`-----BEGIN PRIVATE KEY-----`). GitHub hands out PKCS#1 (`-----BEGIN RSA PRIVATE KEY-----`).
  In Node, auth-app turns PKCS#1 into PKCS#8 by itself; in a Worker it cannot, and the login fails with `KeyRefused`, whose
  message says only PKCS#8 is taken. Convert the key once: `openssl pkcs8 -topk8 -nocrypt -in app.pem -out app.pkcs8.pem`. No
  Node compatibility flag is needed in a Worker: auth-app signs with WebCrypto there.
- **The check at build.** An App login sends one `GET /app`, and an installation login asks for its token once, when the Layer
  is built. A key that cannot sign stops it with `LoginFailed { cause: KeyRefused }` and sends nothing; a key or an App id
  GitHub refuses stops it with `LoginFailed { cause: ClientError }`.
- **Who each route goes as.** A route declared `auth: "app"` goes with the App's JWT. Every other route goes as the login: the
  App's JWT for an App login, the installation token for an installation login. A route declared `auth: "none"` and a call's
  own `token` go as they say.
- **The token is auth-app's.** auth-app signs each JWT (ten minutes long), asks for the installation token, keeps it 59
  minutes, and asks again after that, once for any number of calls at the same time. The client keeps no token of its own. A
  token GitHub revokes before then fails its calls with a 401 `ClientError`.
- **A token whose answer does not read is ended at once.** When GitHub's answer to the token ask holds a token but another field
  does not read, auth-app will never get the token, so the login sends `DELETE /installation/token` with it, and fails as before:
  `LoginFailed { cause: Undecodable }`. However that revoke ends, the failure is the same.
- **Narrowing.** `repositories` takes names and `permissions` takes GitHub's own permissions, each at a level GitHub gives it
  (`GitHub.Login.Permissions`). An empty list, an empty set, an unknown permission and a level GitHub lacks do not build.
- **auth-app's one request goes through this client**: the token route is sent with `GitHub.call`, so it gets the same
  address, headers, redirect rules, span and errors as any call, and the fake below can answer it.
- **Clock skew.** When GitHub refuses a request sent with the App's JWT because the JWT's time is off by its clock (its
  `iat` and `exp` texts, at any status of 400 or more), the request is signed again on GitHub's clock, read from the reply's
  `date` header, and sent once more; what comes back then is the answer. With no `date` that reads, the call fails with
  GitHub's own `ClientError`. The difference is not kept, as in auth-app's own `hook`, which this client does not use.
- **A new token's first 401.** A request sent with the installation token that gets a 401 is sent again with the same token
  after 1 s, then 2 s, then 3 s..., while each try starts within 5 seconds of the token's making: a new token may not have
  reached all of GitHub's servers. After the last try the call fails with GitHub's own 401. A call's own `token` and an
  `auth: "none"` route are never sent again.
- **What never shows:** no form of the key, a JWT or an installation token is in an error, a span or a log line.

### A narrowed token of your own

`@kalfa/github/AccessToken` gives `AccessToken`, the token ask as one ordinary operation: a caller that needs a new token for
each narrowing, and GitHub's whole answer, runs it with `GitHub.call` over a service logged in as the App.

```ts
import * as GitHub from "@kalfa/github";
import { AccessToken, read } from "@kalfa/github/AccessToken";
import { Effect } from "effect";

// POST /app/installations/678/access_tokens, sent as the App, with exactly the parts given.
const token = GitHub.call(AccessToken, {
  params: { installation_id: 678 },
  payload: { repositories: ["hello-world"], permissions: { issues: "write" } },
}).pipe(Effect.flatMap(read));
```

- **What is sent.** `repositories` and `permissions` as given; a part left out is not sent, never as `null`. The call takes no
  per-call token: it goes as the App.
- **What comes back.** The call gives `Issued`: `token` as a `Redacted` from the moment it is read, and every other field as
  GitHub sent it, unread. So the caller holds the token, and can end it, even when the rest does not read. `read` reads the rest:
  `expires_at` as an instant, and GitHub's own `permissions`, `repository_selection` and `repositories` when GitHub sends them.
  A field that does not read fails `read` as the call would have: `GitHubError` of the token route, `Undecodable` answer, and the
  token is in no part of that failure. `permissions` is read whole, as `unknown`, so a
  caller decodes it with its own Schema and a permission GitHub adds later is seen.
- **The client keeps none of it.** No cache and no renewal: the caller decides what the token means and when it ends.
- **Ending a token.** `RevokeToken` is `DELETE /installation/token`: call it with the token as the call's own,
  `GitHub.call(RevokeToken, {}, { token })`, to end a token you will not use. GitHub answers 204, and 401 for a token it takes
  no more.
- **Why its own entry point.** The root re-exports `Login`, so a route declared there would load before `route` exists.

The real GitHub is read once per run by `GitHubLive.integration.test.ts`, anonymously: an anonymous read of a repo, `/zen` and
a missing repo. It skips, with its reason, when GitHub's limit of 60 an hour for the address is used up.

## Test a caller

`@kalfa/github/test` holds a fake GitHub, a Layer of the `GitHub` service, so a caller's tests run its real decoding on
GitHub's own JSON.

```ts
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";

const layer = GitHubTest.layer([
  GitHubTest.answer(ListCheckRuns, () => ({
    total_count: 1,
    check_runs: [{ id: 7, name: "lint", status: "completed", conclusion: null, head_sha: "abc" }],
  })),
  GitHubTest.refuse(CancelRun, { status: 409, message: "Cannot cancel a workflow run that is completed." }),
]);
```

- **`answer(op, f)`** replies with `f`'s value written as JSON text, status 200. `f` is handed the params, the query and the
  payload the request carried, as encoded (a number a Schema reads from text is the text), and the payload is `undefined`
  when no body was sent. A route whose only 2xx is not 200 asks for the status: `answer(CancelRun, f, { status: 202 })`. The
  value is part of the description's answer: every key is optional, at any depth, and a key the description lacks does not
  compile. Fields the caller does not read are fine, as GitHub sends them.
- **`refuse(op, said)`** replies with a 4xx and GitHub's own error body, which `call` reads as it reads GitHub's. The fake runs
  the live client's rate-limit rule, so `refuse` with status 429, or a 403 whose message names a secondary rate limit, is a
  rate limit: the fake waits it out on the Clock and asks again, as the live client does. A refusal answers the same each time,
  so it fails with `RateLimited` once the waiting passes the longest wait.
- **A login** is not needed: the fake stands where the live Layer goes, so a caller's test never logs in. A request the fake is
  handed says who it would go as in `auth` (`Login`, `App`, `None` or `Token`). This package's own laws log in as the App and as
  an installation over this fake, with throwaway keys, in Node and in workerd.
- **`layer(answers, options)`** answers each request with the first answer for its route text. A request no answer covers dies,
  naming the route, since a test that forgot to declare it has a bug. `poll` is the service's poll interval, 30 seconds by
  default. `longestWait` is the longest wait, `github.longest-wait`'s default of 15 minutes unless given. A test whose answer
  is a rate limit waits on `TestClock`, so it hangs unless it moves the clock; give `{ longestWait: "0 seconds" }` to see the
  `RateLimited` at once. Each try calls the answer again, so an answer that counts can limit, then answer.
- **`pages(op, list)`** answers a list route with several pages: page k of `list` answers the request whose `page` query is k (none
  is 1), and GitHub's `link` header is written between the pages (`next` and `last` on every page but the last, `prev` and `first`
  on every page after the first). Each page is typed as `answer`'s value is, the list holds at least one page, a request past the
  end dies naming the route and the page, and only a GET with a declared answer compiles. A plain `answer` on a list route sends no
  `link` header, so `GitHub.pages` reads it as one page.

  ```ts
  const layer = GitHubTest.layer([
    GitHubTest.pages(ListBranches, [[{ name: "master" }], [{ name: "octocat-patch-1" }], [{ name: "test" }]]),
  ]);
  ```

## Test a caller below the login

`GitHubTest.httpClient(answers, options)` stands where `FetchHttpClient.layer` goes, under the live Layer. The live client and
auth-app run for real, the App's JWT and the token ask included, and the same answers `layer` takes reply. Use it to test a
caller that logs in, or that reads who a request went as.

```ts
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import * as GitHubTest from "@kalfa/github/test";
import { Layer, Redacted } from "effect";

const github = GitHubTest.httpClient([GitHubTest.answer(GetRepo, () => ({ id: 1 })), tokenAnswer], {
  app: { appId: 4242, publicKey: spkiPem },
});

const live = GitHubLive.layer({
  login: new GitHub.Login.Installation({ appId: 4242, key: Redacted.make(pkcs8Pem), installationId: 7 }),
  settings,
}).pipe(Layer.provide(github.layer));

// Once a program has run over `live`: every request the stand-in read, in order.
const sent = github.sent();
```

- **What it gives.** `layer` is a `Layer<HttpClient>` that needs nothing. `sent()` is a copy of every request it read, in order,
  refused ones included, each as a `GitHub.Request`: the answer's `route`, the `path` after the address's own, the `params`, the
  `query`, the `body`, and `auth`, which is `Token` with the bearer text sent (a `Redacted`), or `None`.
- **`apiUrl`** is GitHub's address as `github.api-url` says it, `https://api.github.com` by default. A request must have its origin
  and a path under its path (`/api/v3/...` for `https://<host>/api/v3`). Any other request dies, naming its origin and path: an
  answer that redirects off GitHub lands here.
- **Which answer.** The path is matched against every answer of the request's method, and the most concrete template wins, as
  OpenAPI ranks them: `GET /user/repos` before `GET /user/{account_id}`, and `{base}...{head}` before `{basehead}`. Two answers for
  the same template go by list order. A request no answer covers dies, naming its method and path, as in `layer`.
- **What the answer is handed.** Path values and query values are texts, as a URL carries them: a number a call sent is its text. A
  `k[]` key is the list under `k`, and an empty list, which the live client does not send, is no key. A route's `accept` is there
  only when it is not the live default.
- **`app`** is `{ appId, publicKey }`, the public half as SPKI PEM text. With it, a bearer that is a JWT (two dots) must be RS256,
  name the App's id as `iss` (as a number or its text), and verify with the key, or the reply is GitHub's 401, "A JSON web token
  could not be decoded", and the answer is not run. A bearer with no dot, such as an installation token, is not checked. A key
  that does not decode stops the Layer when it is built. The check runs on WebCrypto, so it runs in a Worker too.
- **What it does not do.** It checks no JWT's time, and no route's need for a JWT: read `sent()` for that. It waits out no rate
  limit and follows no redirect: the live client above it does both, by its own settings, so a `refuse(op, { status: 429 })` runs
  the live client's wait.

## What is checked at run time only

These routes have an answer the description cannot describe to the compiler, so `route` takes any `success` for them:
no 2xx status (a redirect to a download), an answer that is not JSON, or a JSON object with free keys.

No 2xx status:

- `GET /orgs/{org}/migrations/{migration_id}/archive`
- `GET /repos/{owner}/{repo}/actions/artifacts/{artifact_id}/{archive_format}`
- `GET /repos/{owner}/{repo}/actions/jobs/{job_id}/logs`
- `GET /repos/{owner}/{repo}/actions/runs/{run_id}/attempts/{attempt_number}/logs`
- `GET /repos/{owner}/{repo}/actions/runs/{run_id}/logs`
- `GET /repos/{owner}/{repo}/tarball/{ref}`
- `GET /repos/{owner}/{repo}/zipball/{ref}`
- `GET /user/migrations/{migration_id}/archive`

An answer that is not JSON (declared `body: "text"`):

- `GET /octocat`
- `GET /zen`
- `POST /markdown`
- `POST /markdown/raw`

A JSON object with free keys:

- `GET /emojis`
- `GET /orgs/{org}/copilot/billing`
- `GET /orgs/{org}/copilot/content_exclusion`
- `GET /repos/{owner}/{repo}/languages`
- `POST /app-manifests/{code}/conversions`

That is 17 routes, read from the types of `@octokit/openapi-types` 29.0.1.

## Where the types come from, and their date

The types are `@octokit/openapi-types` 29.0.1: GitHub's REST description, made into types by Octokit. They are a dev
dependency pinned to one exact version, and nothing of them ships: this package imports them with `import type` only.

They describe REST API version **2022-11-28**. The package records no date, so `GitHub.apiVersion` is typed by what the
types say: the compiler reads three changes that version 2026-03-10 made (a workflow dispatch's `return_run_details` key
and its 204, and a pull request's `merge_commit_sha`), and the date does not compile when they disagree with
`"2022-11-28"`. A client that sends a version header sends this date.

The types lag GitHub's description by days to months. A route GitHub added after the pinned release does not compile
until the pin moves.

## How a bump goes

A bump is one catalog line in the workspace file and one `pnpm install`. Then a typecheck says what moved:

- The date law goes red when the types describe another date. Change `GitHub.apiVersion`, and read the new date's
  changes before a client sends it.
- The run-time-only law goes red when that list of 17 changed. Change the list above with it.
- The route laws go red when a vector route, or the shape of the generated types, changed.

## What this package never does

It never logs, never prints and imports no other package of its repository, no Node module and no telemetry. Its one
dependency outside its repository is `@octokit/auth-app`, for the App and installation logins.
