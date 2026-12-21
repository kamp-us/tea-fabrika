# `@kalfa/github`

The root entry point: declaring an operation, calling it, reading a list in pages, watching a read, and the `GitHub`
service a call runs through. Import it whole, as a namespace:

```ts
import * as GitHub from "@kalfa/github";
```

The errors are on [their own page](./errors.md), and `Login` on [its own page](./Login.md).

## `route`

```ts
route(routeText, options?): Route<...>
```

Declares a REST operation by its route text. The route text and every part of `options` are checked against GitHub's
description at compile time.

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

- **The route text** must be one the description has, in its own spelling: the method in capitals, one space, the path
  with its `{name}` parts. `"GET /repos/{owner}/{repo}/commits/{ref}/check-rnus"` does not compile. A route text with a
  method GitHub has not got, which only a caller that skipped the types can write, throws.
- **`query`** is a record of Schemas. Each key must be a query parameter of the route, each value must be one the
  description takes, and a required parameter must be declared, and declared required.
- **`payload`** is the Schema of the request body. It must fit the description's body, and it must name no key the body
  lacks, at any depth. A route whose body is required cannot be declared without one, and a route with no body cannot
  take one. Where the description leaves an object open, such as a workflow dispatch's `inputs`, any key fits below it.
- **`success`** is the Schema of the answer. Every field it names must be a field GitHub sends, at any depth, and every
  value it takes must be one GitHub sends (`null` aside). It does not check a field marked required where the
  description marks it optional, so that is read at run time. A route whose 2xx answers carry no body takes no
  `success`.
- **`bodiless`** is needed on a route that has a 2xx with no body beside a 2xx with one, such as a workflow dispatch,
  which answers 204 or 200. The list of statuses must be exactly the description's.
- **`body`** says how the answer is read: `"json"` unless declared. A route GitHub answers only in text (`GET /zen`,
  `GET /octocat`, `POST /markdown`, `POST /markdown/raw`) must say `body: "text"`, and so may a route whose media type
  turns a JSON answer into text (a file read with `accept: "application/vnd.github.raw+json"`). A text route's `success`
  is any Schema that starts at a string, and it is read from the raw text with no JSON step: a text that is also JSON
  stays a text.
- **`auth: "none"`** declares a route that sends no token, however the service is logged in. Such a route takes no
  `token` in `call`.
- **`auth: "app"`** declares a route only the App may call, such as `GET /repos/{owner}/{repo}/installation`. It is sent
  with the App's JWT, whether the service is logged in as the App or as one of its installations. It takes no `token` in
  `call` either. On a service logged in with a plain token or with `Login.Injected` it dies, naming the route, before
  anything is sent.
- **`accept`** is the media type the route asks for, there only when declared.

A path parameter's name comes from the route text, and its type from the description (the run id of a cancel is a
number). Some routes have an answer the description cannot describe to the compiler, so `route` takes any `success`
for them: they are listed in [the types reference](./types.md#routes-checked-only-at-run-time).

## `call`

```ts
call(operation, input, options?): Effect<Success<Op>, GitHubError | RateLimited, GitHub | Services<Op>>
```

Sends a declared operation through the `GitHub` service and reads the answer.

```ts
import * as GitHub from "@kalfa/github";
import { Effect } from "effect";

// Effect<{ check_runs: ReadonlyArray<...> }, GitHubError | RateLimited, GitHub.GitHub>
const runs = GitHub.call(ListCheckRuns, {
  params: { owner: "o", repo: "r", ref: "feature/x" },
  query: { per_page: 100 },
});
```

- **The input** is what the route declared, and nothing else: `params` when the route text has `{name}` parts, `query`
  when a query was declared (required when it holds a required key), and `payload` when a payload was declared. A
  payload is the decoded type of its Schema.
- **The result** is the decoded `success`, `void` when no success was declared, or an `Option` of it for a route that
  also has a 2xx with no body. Fields the caller did not declare are dropped.
- **`options.token`** is a `Redacted` string: the token this one call is sent with, in place of the service's login.
  It does not compile on a route that may be `auth: "none"` or `auth: "app"`. A cast that gets one past the types makes
  the call die, naming the route and never the token, before anything is sent. The token is never put in the path, the
  query, a span or an error.
- **The path.** Each `{name}` is filled with `encodeURIComponent`, so `feature/x` stays one segment. A name is read only
  as an own key. A missing name, an empty or blank text, `.`, `..`, a number that is not whole and a lone surrogate are
  refused.
- **What is left out is not sent.** A key whose value is `undefined` is left out of the query and the body, at any
  depth. An explicit `null`, `0`, `false`, `""`, `[]` and `{}` are sent. An `undefined` inside a list, a number JSON
  cannot hold, and a key the Schema lacks are refused.
- **Schemas stay Effects.** Encoding the input and decoding the answer run through Effects, so a Schema that is async or
  needs a service works, and its services show in the call's requirements.
- **Failures.** The call fails with `GitHubError` when the input cannot be encoded (nothing is sent then), when GitHub
  answers with a 4xx or 5xx, when no answer came, or when the answer cannot be read, and with `RateLimited` when the
  service says so. See [the errors](./errors.md).

`call` also takes a GraphQL operation: see [`GraphQL`](#graphql).

## `pages`

```ts
pages(operation, input): Stream<Success<Op>, GitHubError | RateLimited, GitHub | Services<Op>>
```

Reads a list route as a Stream with one element per page, each decoded by the route's `success`. It takes the same
input as `call`.

- **The next page.** After each page the `link` header is read as RFC 8288 writes it. The next request is the same
  request with the query of the `rel="next"` link in place of its own, sent on the route's own path: GitHub writes its
  links with `/repositories/<id>/` in the path, and the token never goes to an address GitHub wrote. No header, or none
  with a next link, ends the stream. A link's key with `[]` after it is read as the list under the key without it, so a
  list query goes out on page 2 as it did on page 1.
- **What fails the stream.** A page that fails, with the error `call` gives for that reply; a `link` header that cannot
  be read, or one with two next links; and a next link to a query this stream already sent, which would never end. Each
  header failure is an `Undecodable` answer that names no part of the header, and the page that came with the header is
  given first. A stray comma (an empty list element, RFC 9110 section 5.6.1.2) is skipped, any number of them; a header
  with no link in it at all fails the stream.
- **Which routes.** Only a GET with a declared `success` and no 2xx without a body compiles. A route typed over several
  route names, such as `GitHub.AnyRoute`, does not compile either. Any such GET is taken, and a single read is a stream
  of one page. A route forced past the types dies when the stream runs, naming the route, and nothing is sent.
- **The page size** is the route's own `per_page`. `pages` sets none.
- **No cap.** There is no page or item limit and no setting for one.

Not read: how the compare endpoint pages (GitHub sends no link there, so `pages` reads one page), an empty repository's
409 (it fails the stream as a `ClientError`, as `call` does), and endpoints paged by `since`.

## `watch`

```ts
watch(operation, input, options?: { every?: Duration.Input }): Stream<Success<Op>, GitHubError | RateLimited, GitHub | Services<Op>>
```

Reads one GET again and again, as a Stream: its first answer at once, then each answer that differs from the one before.
It takes the same input as `call`.

- **Which routes.** Only one GET with a declared `success` compiles. A route with a 2xx without a body may be watched: its
  answer is an `Option`, and none then some is a change. A write, a GET with no `success`, a GraphQL operation and a route
  typed over several route names do not compile. A route forced past the types dies when the stream runs, naming the
  route, and nothing is sent. There is no `token` option.
- **The first answer.** The first read goes out when the stream starts, and its answer comes out at once.
- **The interval.** `every`, or the service's [`poll`](#github) (`github.poll-interval`, 30 seconds) when left out. An
  interval that is not above zero and finite dies before anything is sent. Each read after the first waits the
  interval from when the consumer pulls again, so a slow consumer slows the reads, and two reads never overlap or catch
  up.
- **The input** is checked and encoded once, as `call` does it. Input that does not encode fails the stream with
  `GitHubError` before anything is sent.
- **What counts as a change.** Two answers are the same when Effect's `Equal.equals` says their decoded values are. A
  field the Schema drops, the order of keys, a header, an ETag and the status never make a change. For another
  comparison, read the stream with `Stream.changesWith` yourself.
- **What fails the stream.** A read that fails, with the error `call` gives for that reply. The values given before
  stay given, and nothing more is sent.
- **What a repeat costs.** On the live Layer each read is an ordinary GET, so it goes with the tag of the last answer
  (see [Remembered answers](./live.md#remembered-answers)). GitHub says a `304` to a correctly authenticated request
  does not count against the primary rate limit.
- **Stopping.** The watch reads while its consumer pulls: `Stream.take`, `Stream.takeUntil`, or interrupting the fiber
  that runs it stops it.

## `GraphQL`

Effect's own `GraphQL` namespace from `effect/graphql`, re-exported. Declare an operation with `GitHub.GraphQL.query` or
`GitHub.GraphQL.mutation`, with a static operation name, and pass it to `call` with its variables directly, and
`{ token }` if this call should use its own token.

```ts
import * as GitHub from "@kalfa/github";
import { Schema } from "effect";

const ReadNode = GitHub.GraphQL.query("ReadNode", {
  document: "query ReadNode($id: ID!) { node(id: $id) { id } }",
  variables: { id: Schema.String },
  result: Schema.Struct({ node: Schema.NullOr(Schema.Struct({ id: Schema.String })) }),
});

const node = GitHub.call(ReadNode, { id: "MDQ6VXNlcjU4MzIzMQ==" });
```

- The variables Schema encodes a JSON object before any send, and the result Schema decodes the `data` object. It is
  one call, not a paging, subscription or partial-success API.
- The live Layer sends a JSON POST to the configured API address plus `/graphql`. For Enterprise, a terminal `/api/v3`
  becomes `/api/graphql`, keeping the origin and any path before it. The POST is not forwarded on a redirect.
- A GraphQL `errors` array fails the call even with valid `data`, as `GraphQLErrors`. HTTP rate limits use the same
  wait budget as REST; a limit reported in an HTTP 200 error body is not retried. Only a sent mutation may have applied
  after a 5xx or a lost answer.
- Both provided Layers support it. A hand-built REST-only `GitHub` service refuses it before sending.
- The package's tests check its own test documents against its pinned GitHub.com schema, offline. It does not check
  your documents, check a result Schema against its selection, or check permissions.
- It is a preview: Effect's GraphQL namespace is experimental, and a constructor call through the re-export may be
  refused by a checker that flags experimental API use. It has not been checked by a live GitHub read.

## `apiVersion`

```ts
apiVersion: "2022-11-28";
```

The date of the REST API the types describe, sent by the live Layer as `X-GitHub-Api-Version`. It does not compile when
the types move to another date. See [the types reference](./types.md).

## `GitHub`

The service `call` sends a request through. The live Layer and the fake provide it.

```ts
class GitHub extends Context.Service<GitHub, {
  readonly send: (request: Request) => Effect<Reply, GitHubError | RateLimited>;
  readonly sendGraphQL?: (request: GraphQLRequest) => Effect<Reply, GitHubError | RateLimited>;
  readonly sendDeviceFlow?: (request: DeviceFlowRequest) => Effect<Reply, GitHubError | RateLimited>;
  readonly poll: Duration;
}>
```

- `send` answers a request with GitHub's reply, or fails with `GitHubError` or `RateLimited`. The live client and the
  fake wait out a rate limit inside `send`; a service made by hand need not.
- `sendGraphQL` is optional, so a hand-built REST service still works.
- `sendDeviceFlow` sends the device flow's two requests to `github.web-url`, with no login. It sends nothing at or after
  an `AskToken`'s `expiresAt`, so it waits out no rate limit that would end there. It is optional too: `Login.deviceFlow`
  dies on a service without it, before anything is sent.
- `poll` is how often a [watch](#watch) asks again when it gives no `every`: `github.poll-interval`.

## `Login`

The logins the live Layer takes: `Login.Token`, `Login.Injected`, `Login.App`, `Login.Installation`. See
[Login](./Login.md).

## `refusedBy`

```ts
refusedBy(operation, side: "input" | "answer"): (error: SchemaError) => GitHubError
```

The failure `call` gives when a route's Schema refuses its input or its answer: a `GitHubError` of the route, with an
`Undecodable` reason of that side, the Schema's message, and its `SchemaError` as the cause. A route that reads part of
its answer in a second step, as `AccessToken`'s `read` does, uses it so that a refusal reads the same whichever step made
it.

## Types and models

| Name                | What it is                                                                                                                                                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Route`             | A declared REST operation, made only by `route`: the route text, its method and path template, and the declared parts.                                                                                                                   |
| `RouteName`         | A route text GitHub's description has.                                                                                                                                                                                                   |
| `AnyRoute`          | Any declared operation: what `call` takes and what a fake is declared over.                                                                                                                                                              |
| `Method`            | A Schema of the five methods the description uses: `GET`, `PUT`, `POST`, `PATCH`, `DELETE`.                                                                                                                                              |
| `Input<Op>`         | What `call` takes for an operation: `params`, `query` and `payload`, each there exactly when the route declared it.                                                                                                                      |
| `Success<Op>`       | What `call` gives: `void`, the decoded success, or an `Option` of it.                                                                                                                                                                    |
| `Services<Op>`      | The services an operation's Schemas need.                                                                                                                                                                                                |
| `CallOptions<Op>`   | `{ token? }`, or `{ token?: never }` on a route that may be `auth: "none"` or `auth: "app"`.                                                                                                                                             |
| `Pageable<Op>`      | What `pages` takes beside the route: nothing for a pageable route, and a readable refusal for any other.                                                                                                                                 |
| `Watchable<Op>`     | What `watch` takes beside the route: nothing for one GET with a declared answer, and a readable refusal for any other.                                                                                                                   |
| `WatchOptions`      | What `watch` takes beside its input: `every`, the interval.                                                                                                                                                                              |
| `Request`           | What `call` hands the service: the route text, method, filled path, `params`, `query`, `body`, `auth` and `accept`.                                                                                                                      |
| `GraphQLRequest`    | What `call` hands `sendGraphQL`: the operation's name and kind, the POST body, and `auth`.                                                                                                                                               |
| `DeviceFlowRequest` | One of the device flow's two requests: `AskCode { clientId, scope? }` or `AskToken { clientId, deviceCode, expiresAt }`, the device code a `Redacted` and `expiresAt` when it runs out. Its constructors are `GitHub.DeviceFlowRequest`. |
| `Reply`             | What the service answers: `status`, `headers` with lowercase names, and `body` as GitHub sent its text. `remembered: true` is there only when GitHub answered `304 Not Modified` and the live client gave the answer it remembered.      |
| `Auth`              | Who a request goes as: `Login` (the service's login), `App` (the App's JWT), `None`, or `Token` (a call's own token). Its constructors are `GitHub.Auth`.                                                                                |
| `QueryValue`        | What a query can carry: a text, a number, a boolean, or a list of them.                                                                                                                                                                  |

A query list is sent as its key with `[]` after it, once per item (`exclude[]=a&exclude[]=b`), as GitHub's description
writes it; an empty list sends nothing.

## Spans

Each call runs in one span, `github.call`. No path, query, header or value is put in it. It has:

| Attribute                                                           | When                                                                                                                                |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `http.request.method`                                               | Always.                                                                                                                             |
| `kalfa.github.operation`                                            | Always: the route text, or the GraphQL operation's name.                                                                            |
| `http.response.status_code`                                         | Once a reply came. `304` for a remembered answer.                                                                                   |
| `kalfa.github.remembered_answer`                                    | `true` when the live client gave a remembered answer for GitHub's `304`, even if the answer then fails its Schema.                  |
| `graphql.operation.name`, `graphql.operation.type`                  | On a GraphQL call.                                                                                                                  |
| `kalfa.github.skew`                                                 | A request sent again with a JWT signed on GitHub's clock: the whole seconds GitHub's clock is ahead.                                |
| `kalfa.github.retries`                                              | A request sent again after a new token's 401: how many times.                                                                       |
| `kalfa.github.limit`, `kalfa.github.until`, `kalfa.github.resource` | A call that gave up on a rate limit: the last limit's kind, its time as ISO text, and its resource when it is one GitHub documents. |
| `kalfa.github.waits`, `kalfa.github.waited`                         | A request that waited out a rate limit: how many times, and the ms from its first limit to its last resend.                         |

`pages` runs in the span `github.pages`, with `http.request.method` and `kalfa.github.operation`. Each page sent is a
child span `github.call` with the attributes of a call and `kalfa.github.page`, its place in the list from 1. Neither span
keeps a value or a cause; a failed one ends failed, and a read cut short ends interrupted.

`watch` runs in the span `github.watch`, with `http.request.method`, `kalfa.github.operation` and `kalfa.github.every`
(the interval in ms). Each read is a child span `github.call` with the attributes of a call and `kalfa.github.read`, its
place in the watch from 1, whether its answer came out or not. A read GitHub answered `304` has
`kalfa.github.remembered_answer`. Each of these spans keeps its success or failure, not a value or a failure cause.

The package never logs and never prints.
