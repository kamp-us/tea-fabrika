# How to call GitHub through a proxy that adds the credential

Use `GitHub.Login.Injected` when your app sends its GitHub calls through a proxy, and the proxy, not your code, adds each
request's credential. Your code never holds a token, so no request leaves kalfa with an `Authorization` header.

This page assumes `settings` are the GitHub settings your app already checked, as in
[How to build the live Layer on your app's own HTTP client](./use-your-own-http-client.md#join-githubs-settings-into-your-group).

## Calls made while a person is signed in

Build the live Layer with `Login.Injected` over your usual HTTP client. The proxy knows who is signed in and adds that
person's credential.

```ts
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import { Effect, Layer } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

const login = new GitHub.Login.Injected();

// Calls made while a person is signed in: the proxy adds that person's credential.
const signedIn = GitHubLive.layer({ login, settings }).pipe(Layer.provide(FetchHttpClient.layer));
```

`GitHubLive.layer` with `Login.Injected` is a `Layer<GitHub, never, HttpClient>`: nothing is checked or sent when it is built.

## A background job that acts for one person

A job that runs with nobody signed in must tell the proxy whom it acts for. Give the live Layer an HTTP client of its own that
adds that header to every request. Here the header is `x-acting-for`; use the one your proxy reads.

```ts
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

The header goes on every request the Layer sends, REST and GraphQL alike. A signed-in call never carries it, since it never
gets that Layer.

## What still sends a header, and what fails

- **A call's own token** still goes as `Authorization: Bearer <token>`, as under any login:
  `GitHub.call(route, input, { token })`.
- **A route declared `auth: "none"`** goes with no `Authorization` header, as it always does.
- **A route declared `auth: "app"`** dies before anything is sent, naming the route: `Login.Injected` holds no App key to sign
  with. Call such a route through a Layer that logs in as the App (`GitHub.Login.App` or `GitHub.Login.Installation`).

## Keep the person header on GitHub

The live client follows redirects itself. On a hop to another host it drops `authorization`, `proxy-authorization` and
`cookie`, and nothing else: a header your HTTP client adds, such as `x-acting-for`, rides on every hop, another host's
included.

So have your proxy drop the person header before a request leaves for any host but GitHub's. GitHub's own address is the one
`github.api-url` names.

## Test it

Put `GitHubTest.httpClient` where `FetchHttpClient.layer` goes, under either Layer. Its `sent()` reads back every request:
each one the login sends shows `auth` as `None`, and a call with its own token shows `Token` with that text.

```ts
import * as GitHubTest from "@kalfa/github/test";

const github = GitHubTest.httpClient([GitHubTest.answer(GetRepo, () => ({ id: 1 }))]);

const live = GitHubLive.layer({ login, settings }).pipe(Layer.provide(github.layer));

// Once a program has run over `live`:
const sent = github.sent(); // [{ route: "GET /repos/{owner}/{repo}", auth: { _tag: "None" }, ... }]
```

`GitHubTest.httpClient` reads REST requests only. To see what a GraphQL request carries, use a stand-in `fetch` under
`FetchHttpClient.layer` and read its headers.

For the rest, see [the `Login` reference](../reference/Login.md), [the live Layer's reference](../reference/live.md),
and [testing a caller below the login](./test-a-caller.md#test-below-the-login).
