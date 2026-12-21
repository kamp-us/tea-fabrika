# How to test code that calls GitHub

`@kalfa/github/test` gives two stand-ins. `GitHubTest.layer` is a fake `GitHub` service: provide it where the live
Layer would go, and your code's real decoding runs on GitHub's own JSON. `GitHubTest.httpClient` is a fake HTTP
client: provide it under the live Layer, and the live client and the login run for real.

Use the fake service for most tests. Use the fake HTTP client when the test is about the login, or about who a request
went as.

## Answer a call with the fake service

```ts
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";

const layer = GitHubTest.layer([
  GitHubTest.answer(ListCheckRuns, () => ({
    total_count: 1,
    check_runs: [{ id: 7, name: "lint", status: "completed", conclusion: null, head_sha: "abc" }],
  })),
  GitHubTest.refuse(CancelRun, {
    status: 409,
    message: "Cannot cancel a workflow run that is completed.",
  }),
]);
```

- **`answer`** replies with your value as JSON, status 200. The value may hold fields your code does not read, as
  GitHub's does, but a field GitHub never sends does not compile. A route whose only 2xx is not 200 asks for the status:
  `answer(CancelRun, f, { status: 202 })`.
- **`refuse`** replies with a 4xx and GitHub's own error body, so your code sees the `ClientError` it would see live.
- **A request no answer covers dies**, naming the route. Declare an answer for every route the test reaches.

Your function is handed the request's `params`, `query` and `payload`, so an answer can depend on what was asked.

## Test a rate limit

`refuse` with status 429, or a 403 whose message names a secondary rate limit, is a rate limit. The fake waits it out
on the Clock, as the live client does, so the test hangs unless it moves `TestClock`. To see the `RateLimited` error at
once, give the Layer a longest wait of zero:

```ts
const limited = GitHubTest.layer([GitHubTest.refuse(GetRepo, { status: 429 })], {
  longestWait: "0 seconds",
});
```

## Answer a list in pages

`GitHubTest.pages` answers a list route with several pages, and writes GitHub's `link` header between them, so
`GitHub.pages` follows them as it would live.

```ts
const layer = GitHubTest.layer([
  GitHubTest.pages(ListBranches, [
    [{ name: "master" }],
    [{ name: "octocat-patch-1" }],
    [{ name: "test" }],
  ]),
]);
```

## Test a watch

`GitHubTest.answer` runs your function on each send, so a watch sees whatever the test changes between reads. Run the
watch in a fiber of its own, change the answer, and move `TestClock` by the interval to make the next read.

```ts
import { it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Effect, Fiber, Stream } from "effect";
import { TestClock } from "effect/testing";

it.effect("gives the new name after it changes", () =>
  Effect.gen(function* () {
    let name = "Hello-World";
    const layer = GitHubTest.layer([GitHubTest.answer(GetRepo, () => ({ full_name: name }))]);

    const fiber = yield* Effect.forkScoped(
      GitHub.watch(
        GetRepo,
        { params: { owner: "octocat", repo: "Hello-World" } },
        { every: "1 minute" },
      ).pipe(Stream.take(2), Stream.runCollect, Effect.provide(layer)),
    );

    yield* TestClock.adjust("1 minute"); // the same answer: the watch gives nothing new
    name = "Hello-There";
    yield* TestClock.adjust("1 minute"); // a new answer: the watch gives it

    yield* Fiber.join(fiber); // [{ full_name: "Hello-World" }, { full_name: "Hello-There" }]
  }),
);
```

- **The first read** goes out when the stream starts, with the clock untouched.
- **The interval** is the watch's `every`, else the fake's `poll` (30 seconds, or `layer`'s `poll` option).
- **An equal answer** gives nothing: move the clock again to read once more.
- **The fake answers `200` each time**, so it tests what your code does with the changes, not GitHub's `304`.

## Answer a GraphQL operation

For a GraphQL query or mutation, `answer` takes the declared operation, and your function returns GitHub's raw
envelope, not the decoded result:

```ts
const fake = GitHubTest.layer([
  GitHubTest.answer(ReadNode, ({ id }) => ({
    data: {
      node: { id },
    },
  })),
]);
```

## Test below the login

`GitHubTest.httpClient` takes the same answers, and stands where `FetchHttpClient.layer` goes. Its `sent()` reads back
every request, in order, with who it went as.

```ts
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import * as GitHubTest from "@kalfa/github/test";
import { Layer, Redacted } from "effect";

const github = GitHubTest.httpClient([GitHubTest.answer(GetRepo, () => ({ id: 1 })), tokenAnswer], {
  app: { appId: 4242, publicKey: spkiPem },
});

const live = GitHubLive.layer({
  login: new GitHub.Login.Installation({
    appId: 4242,
    key: Redacted.make(pkcs8Pem),
    installationId: 7,
  }),
  settings,
}).pipe(Layer.provide(github.layer));

// Once a program has run over `live`: every request the stand-in read, in order.
const sent = github.sent();
```

- **With `app` given**, every JWT the login signs must verify with that public key and name that App, or the stand-in
  answers GitHub's 401. Use a throwaway key pair made for the test.
- **`tokenAnswer`** is your answer for the token route, `POST /app/installations/{installation_id}/access_tokens`.
- **It reads REST requests only.** To see what a GraphQL request carries, use a stand-in `fetch` under
  `FetchHttpClient.layer` and read its headers.

## See also

- [The `@kalfa/github/test` reference](../reference/test.md), for every option and rule of the two stand-ins.
