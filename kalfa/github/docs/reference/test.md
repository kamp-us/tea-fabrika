# `@kalfa/github/test`

Two stand-ins for a caller's tests. `layer` is a fake `GitHub` service that answers in GitHub's own JSON, so the
caller's real decoding runs. `httpClient` takes the same answers one level down, as the HTTP client under the live
Layer, so the live client and the login run for real.

```ts
import * as GitHubTest from "@kalfa/github/test";
```

A login is not needed under `layer`: the fake stands where the live Layer goes. A request it is handed says who it would
go as in `auth` (`Login`, `App`, `None` or `Token`).

## `answer`

```ts
answer(operation, f, options?): Answer
answer(graphqlOperation, f): GraphQLAnswer
```

Replies with `f`'s value, status 200 or the status given.

- **`f` is handed** the request's `params`, `query` and `payload` ([`Asked`](#types)), as encoded: a number a Schema
  reads from text is the text, and `payload` is `undefined` when no body was sent.
- **`f` runs on each send**, so an answer that reads state the test changes gives a new value to the next read: a
  `GitHub.watch` sees the change.
- **The value** is part of the description's answer: every key is optional, at any depth, and a key the description
  lacks does not compile. Fields the caller does not read are fine, as GitHub sends them. `undefined` makes an empty
  body, for a status with none. A text route's value is sent as the text itself; any other is written as JSON.
- **`options.status`** is required when 200 is not one of the route's 2xx statuses, and takes exactly those statuses:
  `answer(CancelRun, f, { status: 202 })`.
- **For a GraphQL operation**, `f` is handed the call's encoded JSON variables and returns GitHub's raw envelope, such as
  `{ data: { ... } }`, not the decoded result.

## `refuse`

```ts
refuse(operation, { status, message?, documentation_url?, errors? }): Answer
```

Replies with a 4xx (`status` is 400 to 499) and GitHub's own error body, which `call` reads as it reads GitHub's. Each
field given is in the body, and each left out is not. A 429, or a 403 whose message names a secondary rate limit, is a
rate limit: the fake waits it out on the Clock and asks again, as the live client does. A refusal answers the same each
time, so it fails with `RateLimited` once the waiting passes the longest wait.

## `pages`

```ts
pages(operation, [page1, page2, ...]): Answer
```

Answers a list route with several pages. Page k of the list answers the request whose `page` query is k (none is 1).
GitHub's `link` header is written between the pages: `next` and `last` on every page but the last, `prev` and `first` on
every page after the first, under `https://api.github.com`. Each page is typed as `answer`'s value is. The list holds at
least one page. A request past the end dies, naming the route and the page. Only a GET with a declared answer compiles.
A plain `answer` on a list route sends no `link` header, so `GitHub.pages` reads it as one page.

## `answerDeviceFlow`

```ts
answerDeviceFlow(f: (asked: DeviceFlowRequest) => { status?, body }): DeviceFlowAnswer
```

The fake's answer for the device flow, in the list `layer` takes. `f` is called once per request, the code request and
each poll, and its `body` goes back as JSON with its `status`, 200 unless given. Script GitHub's own JSON, such as
`{ error: "authorization_pending" }` then `{ access_token: "..." }`, and the flow's real reading runs. The flow waits
between polls on the Clock, so a test on `TestClock` moves it.

## `layer`

```ts
layer(answers, { poll?, longestWait? }?): Layer<GitHub>
```

A fake `GitHub` service. It answers each request with the first answer in the list for its route text (or, for GraphQL,
its name, kind and document).

- **A request no answer covers dies**, naming the route, since a test that forgot to declare it has a bug. A device
  flow request with no `answerDeviceFlow` in the list dies naming the device flow.
- **`poll`** is the service's poll interval, the one `GitHub.watch` waits when it gives no `every`: 30 seconds unless
  given.
- **`longestWait`** is the longest wait: 15 minutes, `github.longest-wait`'s default, unless given. A test whose answer
  is a rate limit waits on `TestClock`, so it hangs unless it moves the clock; give `{ longestWait: "0 seconds" }` to
  see the `RateLimited` at once. Each try calls the answer again, so an answer that counts can limit, then answer.

## `httpClient`

```ts
httpClient(answers, { apiUrl?, app? }?): Client
```

Stands where `FetchHttpClient.layer` goes, under `GitHubLive.layer`. The live client and auth-app run for real, the
App's JWT and the token ask included, and the same answers `layer` takes reply.

- **What it gives.** `layer` is a `Layer<HttpClient>` that needs nothing. `sent()` is a copy of every request it read,
  in order, refused ones included, each as a `GitHub.Request`: the answer's `route`, the `path` after the address's own,
  the `params`, the `query`, the `body`, and `auth`, which is `Token` with the bearer text sent (a `Redacted`), or
  `None`.
- **`apiUrl`** is GitHub's address as `github.api-url` says it, `https://api.github.com` by default. A request must have
  its origin and a path under its path. Any other request dies, naming its origin and path: an answer that redirects off
  GitHub lands here.
- **Which answer.** The path is matched against every answer of the request's method, and the most concrete template
  wins, as OpenAPI ranks them: `GET /user/repos` before `GET /user/{account_id}`, and `{base}...{head}` before
  `{basehead}`. Two answers for the same template go by list order. A request no answer covers dies, naming its method
  and path.
- **What the answer is handed.** Path values and query values are texts, as a URL carries them. A `k[]` key is the list
  under `k`, and an empty list, which the live client does not send, is no key. A route's `accept` is there only when it
  is not the live default.
- **`app`** is `{ appId, publicKey }`, the public half as SPKI PEM text. With it, a bearer that is a JWT (two dots) must
  be RS256, name the App's id as `iss` (as a number or its text), and verify with the key, or the reply is GitHub's 401,
  "A JSON web token could not be decoded", and the answer is not run. A bearer with no dot, such as an installation
  token, is not checked. A key that does not decode stops the Layer when it is built. The check runs on WebCrypto, so it
  runs in a Worker too.
- **What it does not do.** It checks no JWT's time, and no route's need for a JWT: read `sent()` for that. It waits out
  no rate limit and follows no redirect: the live client above it does both. It reads REST requests only.

## Types

| Name               | What it is                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `Asked<Op>`        | What `answer`'s `f` is handed: `params`, `query` and `payload`, as encoded.                                      |
| `Answered<Op, S>`  | What `f` may answer with status `S`: part of the description's answer, or `undefined` for a status with no body. |
| `StatusOption<Op>` | `answer`'s status option: required when 200 is not one of the route's 2xx statuses.                              |
| `Status4xx`        | A status from 400 to 499.                                                                                        |
| `Answer`           | One REST answer: the route text it covers, and its `reply`.                                                      |
| `DeviceFlowAnswer` | The device flow's answer, made by `answerDeviceFlow`.                                                            |
| `GraphQLAnswer`    | One GraphQL answer: the operation's name, kind and document, and its `reply`.                                    |
| `App`              | `{ appId, publicKey }`: the App whose JWTs `httpClient` takes.                                                   |
| `Client`           | What `httpClient` gives: `layer` and `sent()`.                                                                   |
