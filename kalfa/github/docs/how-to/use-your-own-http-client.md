# How to build the live Layer on your app's own HTTP client

`GitHubLive.layer` needs an Effect `HttpClient`, and takes the one your app already provides. Use this when your app
has its own client, such as one that adds a header to every request, and you want GitHub's calls to go through it too.

This page assumes your app reads its settings with a `@kalfa/config` settings group. The login here is a plain token;
any other login fits the same place.

## Join GitHub's settings into your group

`@kalfa/github/Settings` exports `all`, GitHub's five settings. Spread it into your app's group beside your own. Each
has a default, so the group starts with no file at all.

```ts
import { SettingGroup } from "@kalfa/config";
import * as GitHubSettings from "@kalfa/github/Settings";

const Dashboard = SettingGroup.make("dashboard", ...GitHubSettings.all);
```

## Provide your client where `FetchHttpClient.layer` would go

Build the live Layer from the group's values, then provide your client's Layer under it.

```ts
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

// Your app's own HTTP client: here, fetch with a header every request of the app carries.
const AppHttpClient = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;

    return http.pipe(
      HttpClient.mapRequest(HttpClientRequest.setHeader("x-request-source", "dashboard")),
    );
  }),
).pipe(Layer.provide(FetchHttpClient.layer));

const login = new GitHub.Login.Token({ token: Redacted.make(token) });

const GitHubForDashboard = Layer.unwrap(
  Effect.map(Dashboard, (settings) => GitHubLive.layer({ login, settings })),
).pipe(Layer.provide(AppHttpClient));
```

`GitHubForDashboard` still needs the group's own Layer, such as `SettingGroup.layer(Dashboard, { version })`. Every
REST and GraphQL request the Layer sends goes through `AppHttpClient`.

## Check what your client does to a request

The Layer sends each request whole and reads each reply itself. Your client works under it if it does these things:

- **It sends to the URL it is given.** The Layer puts `github.api-url` in front of each REST path, and sends GraphQL
  to a full URL. A client that puts its own base URL in front breaks both.
- **It hands back every reply.** GitHub's 4xx and 5xx answers are how the Layer reads errors and rate limits. A client
  that fails on a status, as `HttpClient.filterStatusOk` does, turns each of them into an `Unavailable` error.
- **It does not follow redirects itself.** The Layer follows each redirect by hand, so it can drop the token once a
  hop leaves GitHub's address. For a client built on `FetchHttpClient`, the Layer sets `redirect: "manual"` for its own
  requests. For any other client, turn its own redirect following off.
- **It leaves retries to the Layer.** The Layer waits out GitHub's rate limits itself, within `github.longest-wait`,
  and says whether a failed write may have been carried out. A client that retries on its own may send a write twice
  without the Layer knowing.

The Layer turns Effect's client span off for its own requests, so no span holds a path or a query, and no trace header
goes to GitHub. A span or a header your client adds by its own code is not turned off.

## Keep your client's headers on GitHub

A header your client adds rides on every request, and on every redirect hop. The Layer drops only `authorization`,
`proxy-authorization` and `cookie` once a hop leaves GitHub's address. If a header of yours must not reach another
host, drop it in your client or your proxy for any host but the one `github.api-url` names.

## See also

- [How to call GitHub through a proxy that adds the credential](./call-github-through-a-proxy.md), for a client that
  adds the credential itself.
- [How to test code that calls GitHub](./test-a-caller.md#test-below-the-login), to put a stand-in client in the same
  place in a test.
- [The `@kalfa/github/live` reference](../reference/live.md), for every header and rule of the live Layer.
