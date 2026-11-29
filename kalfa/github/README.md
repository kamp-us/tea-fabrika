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
service's login. It does not compile on a route that may be `auth: "none"`; a cast that gets one past the types makes the call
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
  ends the stream. The real GitHub serves the link's query on the route's own path (law I2 reads it).
- **What fails the stream.** A page that fails, with the error `call` gives for that reply (`RateLimited` as the service gave it);
  a `link` header that cannot be read, or one with two next links; and a next link to a query this stream already sent, which
  would never end. Each header failure is an `Undecodable` answer that names no part of the header, and the page that came with the
  header is given first. A stream never ends as if the list were done when it was not.
- **Which routes.** Only a GET with a declared `success` and no 2xx without a body compiles, since a write sent once per page would
  repeat it. The types cannot tell which GETs are lists, so any such GET is taken, and a single read is a stream of one page. A
  route forced past the types dies when the stream runs, naming the route, and nothing is sent.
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
  objects or texts, or the one text GitHub sometimes sends. A rate limit answer (403 or 429) is a `ClientError` too.
- `ServerError`: GitHub answered 5xx. `mayHaveApplied` is `true` for a write, which GitHub may have carried out before it
  failed, and `false` for a read.
- `Unavailable`: the request got no answer at all. It comes from a live client, never from `call` alone. `mayHaveApplied` is as
  for `ServerError`, and `cause` is the failure under the HTTP client's error.
- `LoginFailed`: the App login failed (the section "Log in as the App"). `login` is `"app"`, and `cause` is what failed: the
  `GitHubError` of the start check's `GET /app`, or the error the key's sign gave. It never holds the token.
- `Undecodable`: the input could not be encoded (`side` is `input`, and nothing was sent; a query value a URL cannot carry, such as a `null` or an object, is one), or the answer could not be read
  (`side` is `answer`: the SchemaError is its `cause`, and a status this client does not read has none). Its `message` says
  the path and what was expected, and holds no value; the `cause` does, so read it as private.

`GitHubError` has no `message` and no `cause`, on purpose: a failed span renders only those, so nothing under `reason`
reaches a trace. It is the one kalfa error that holds an inner failure and does not set it as its cause, so the lint rule that asks a
wrapper for a cause is told, in the lint config and by name, to leave this class alone, with this reason (law C9).

## The span

Each call runs in one span, `github.call`, with `http.request.method`, `kalfa.github.operation` (the route text) and, once a
reply came, `http.response.status_code`. No path, query, header or value is put in it. The package never logs and never
prints.

## Call the real GitHub

`@kalfa/github/live` gives `GitHubLive.layer({ login, settings })`. With a plain token it is a `Layer<GitHub, never, HttpClient>`;
with the App it is the Layer of the next section. The app provides the HTTP client, such as `FetchHttpClient.layer`.

```ts
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import * as GitHubSettings from "@kalfa/github/Settings";
import { SettingGroup } from "@kalfa/config";
import { FetchHttpClient } from "effect/http";
import { Effect, Layer, Redacted } from "effect";

// The app joins GitHub's settings into its own group: github.api-url, github.poll-interval and github.redirects.
const group = SettingGroup.make("demo", ...GitHubSettings.all);

const live = Layer.unwrap(
  Effect.map(group, (settings) =>
    GitHubLive.layer({ login: new GitHub.Login.Token({ token: Redacted.make(handedIn) }), settings }),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));
```

- **The settings** are checked when the app starts, so a wrong value stops it with its file and line. `github.api-url` is an
  https address with no user, password, query or fragment (default `https://api.github.com`, or `https://<host>/api/v3` for
  GitHub Enterprise Server). `github.poll-interval` is a length of time (default `30 seconds`). `github.redirects` is how many
  redirects one call follows, 0 to 20 (default 20). The Layer takes only a value that passed, so a plain text does not compile.
- **The login** is `GitHub.Login.Token`, a plain token held as a `Redacted`, or `GitHub.Login.App`, the App itself (the next
  section). A plain token is not checked, and nothing is sent when its Layer is built.
- **Each request** goes with `accept` (the route's, else `application/vnd.github+json`), `X-GitHub-Api-Version`
  (`GitHub.apiVersion`), `User-Agent: kalfa-github`, `Authorization: Bearer <token>` unless the route sends nobody, and a JSON
  body with its content type when it has one. A query list is sent as its key repeated.
- **A token a header cannot carry** (not RFC 6750's `token68`) fails the call as `Undecodable` input, naming no part of it, before
  anything is sent: Node's `fetch` would put the token in its own error message.
- **A redirect** is followed by the client, never by `fetch`. Once a hop leaves the address's origin (another host, scheme or
  port), no later request carries `authorization`, `proxy-authorization` or `cookie`, even one back on GitHub's origin. A chain
  longer than `github.redirects` ends as `Undecodable` answer naming the 3xx.
- **What never shows the token:** no URL, no span, no log line, no error and no property of one. No client span is made, so no
  span holds a path or a query, and no trace header goes to GitHub. A request that got no answer fails as `Unavailable`, whose
  cause is what `fetch` raised and never the HTTP client's error, which holds the request's headers.

The real GitHub is read once per run by `GitHubLive.integration.test.ts`, anonymously: an anonymous read of a repo, `/zen` and
a missing repo. It skips, with its reason, when GitHub's limit of 60 an hour for the address is used up.

## Log in as the App

`GitHub.Login.App` holds the App's id (or its client id) and its signing key, an RSA key the app declares with `@kalfa/secrets`.
The key signs in its own store: the client writes the JWT and asks the key's own `sign` for the signature, so it names no store
and no permission, and it imports Secrets for types only.

```ts
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import { Schema } from "effect";
import { Signature, SigningKey } from "@kalfa/secrets";

// The app declares its key as Secrets' README shows; `MaySignWith` is the app's own proof key.
const AppKey = SigningKey.given("github/app-key", { algorithm: Signature.rsaPkcs1v15Sha256, sign: MaySignWith, place: "memory" });

// Layer<GitHub, GitHubError, HttpClient | Secrets | MaySignWith>: the key's needs are the Layer's needs.
const live = GitHubLive.layer({ login: new GitHub.Login.App({ appId: "12345", key: AppKey }), settings });

// A route sent as the App itself.
const GetApp = GitHub.route("GET /app", { auth: "app", success: Schema.Struct({ id: Schema.Int, slug: Schema.String }) });
```

- **The App token** is a JWT that `GitHub.Login.appLogin(key, appId)` writes: the header `{"alg":"RS256","typ":"JWT"}` and the
  claims `{ iat, exp, iss }`, where `iat` is the clock's whole seconds less 60 (for a clock a little ahead of GitHub's), `exp`
  those seconds plus 540 (inside GitHub's ten minutes) and `iss` the App id, as text. Each part is unpadded base64url JSON, and
  the key signs the first two parts and the dot. It fails with the sign's own error (`SecretMissing`, `SecretsUnavailable`, or
  the key's own error), and dies, naming the key, when a cast hands it a key that is not RSA. Its span is `github.app-login`,
  with no attribute.
- **One App token is reused for 8 minutes**, then a new one is signed, so it is never sent in its last minute. Calls made at
  the same moment wait on one sign. A sign that fails is not kept: the next call signs again.
- **Who each route is sent as**, under an App login: a route that says nothing (`"login"`) and a route declared `auth: "app"` go
  with the App token, and a route declared `auth: "none"` goes with no token. Under a plain-token login, a `"login"` route goes
  with the token, and an `"app"` route fails as `LoginFailed`, since the service holds no App login. An `"app"` route takes no
  token of the call's: the types refuse one, and one forced past them dies naming the route, before anything is sent.
- **The start check:** building the Layer signs the first App token and sends `GET /app` with it. Any answer but a 2xx, no
  answer, or a sign that fails stops the start with `GitHubError` for `GET /app`, whose reason is `LoginFailed` for `"app"`.
  So a wrong key or a wrong App id stops the app when it starts, and the app does not start while GitHub is down.
- **A later sign that fails** fails its own call the same way, as `LoginFailed` for that call's route, and sends nothing.
- **What never shows the App token:** it is in the `authorization` header and nowhere else. No span, log line, URL or error
  holds the token, its signature or the signed bytes, and no error holds the claims.

`GitHubLive.integration.test.ts` checks the App login against the real GitHub too. With a throwaway key and the App id of a
real App, GitHub answers `401` with the message `A JSON web token could not be decoded`; with an App id no App has, `404` with
`Integration not found`. Each stops the start as `LoginFailed`. Its last law makes one `GET /app` with a real App's key, when
`KALFA_GITHUB_APP_KEY` (PEM text, or its base64) and `KALFA_GITHUB_APP_ID` are set, and skips, saying so, when they are not. It
prints only the App's `id` and `slug`. It has not run with a real key yet.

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
- **`refuse(op, said)`** replies with a 4xx and GitHub's own error body, which `call` reads as it reads GitHub's.
- **`layer(answers, options)`** answers each request with the first answer for its route text. A request no answer covers dies,
  naming the route, since a test that forgot to declare it has a bug. `poll` is the service's poll interval, 30 seconds by
  default.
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

It never logs, never prints and imports no Node module and no telemetry. Of the other packages of its repository it imports
only the settings engine, in `Settings.ts`, and the types of `@kalfa/secrets`' root, for the App login's signing key.
