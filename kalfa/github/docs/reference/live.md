# `@kalfa/github/live`

The live `GitHub` service: it sends each request to GitHub over Effect's `HttpClient`.

```ts
import * as GitHubLive from "@kalfa/github/live";
```

## `layer`

```ts
layer({ login, settings }): Layer<GitHub, Failure, HttpClient>
```

| Option     | Type                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------- |
| `login`    | A [`Login`](./Login.md)                                                                                             |
| `settings` | [`Settings.Values`](./Settings.md#values): values that passed their setting's check. A plain text does not compile. |

The Layer is a `Layer<GitHub, never, HttpClient>` for `Login.Token` and `Login.Injected`, and a
`Layer<GitHub, GitHubError | RateLimited, HttpClient>` for `Login.App` and `Login.Installation`. Your app provides the
`HttpClient`, such as `FetchHttpClient.layer` from `effect/http`, or its own (see
[How to build the live Layer on your app's own HTTP client](../how-to/use-your-own-http-client.md)).

```ts
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import { Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";

const live = GitHubLive.layer({
  login: new GitHub.Login.Token({ token: Redacted.make(handedIn) }),
  settings,
}).pipe(Layer.provide(FetchHttpClient.layer));
```

## Each request

| Header                 | Value                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `accept`               | The route's `accept`, else `application/vnd.github+json`. GraphQL: `application/json`.                                          |
| `X-GitHub-Api-Version` | `GitHub.apiVersion`. REST only.                                                                                                 |
| `User-Agent`           | `kalfa-github`                                                                                                                  |
| `Authorization`        | `Bearer <token>`, unless the route is `auth: "none"`, or the login is `Login.Injected` and the call brings no token of its own. |
| `content-type`         | `application/json; charset=utf-8`, when the request has a JSON body.                                                            |

- **The address.** A REST path goes after `github.api-url`. GraphQL goes to the same address plus `/graphql`; a
  terminal `/api/v3` becomes `/api/graphql`.
- **A token a header cannot carry** (not RFC 6750's `token68`) fails the call as an `Undecodable` input, naming no part
  of it, before anything is sent: Node's `fetch` would put the token in its own error message.
- **A redirect** is followed by the client, never by `fetch`: the Layer asks a fetch-based client for
  `redirect: "manual"`. Once a hop leaves the address's origin (another host, scheme or port), no later request carries
  `authorization`, `proxy-authorization` or `cookie`, even one back on GitHub's origin. A chain longer than
  `github.redirects` ends as an `Undecodable` answer naming the 3xx. A GraphQL POST is not forwarded on a redirect.
- **A request that got no answer** fails as `Unavailable`, whose cause is what `fetch` raised and never the HTTP
  client's error, which holds the request's headers.
- **Rate limits** are waited out within `github.longest-wait`, as [`RateLimited`](./errors.md#ratelimited) says.
- **The device flow's two requests** go to `github.web-url` plus `/login/device/code` or `/login/oauth/access_token`,
  as a `POST` with `accept: application/json`, `User-Agent` and a JSON body. They never carry the login's token or the
  API version, follow no redirect (a 3xx is an `Undecodable` answer), and wait out a rate limit as any call does.

## Remembered answers

The Layer keeps up to `github.remembered-answers` REST GET answers that came with an ETag, each under the path and query
as sent, the `Accept` sent and the token kalfa sent. A repeat of the same GET sends the tag back as `If-None-Match`, on
its first hop only. When GitHub answers `304 Not Modified` for that tag, the call reads the answer the tag came from
again, through the same Schema and status checks as a fresh one, with its headers freshened by the 304's. It does so even
if a newer read replaced that answer, or it left the table, while the request was out; such a late 304 changes nothing
stored. Its span has status `304` and `kalfa.github.remembered_answer`. A 304 to a send with no tag, or one that names
another tag, fails as an `Undecodable` answer, as it did before.

- **Kept:** a direct 2xx other than `206`, with one valid ETag, no `Cache-Control: no-store` and no `Vary: *`. A fresh
  2xx replaces what was kept. A failure, a write, a `singleAttempt` send, GraphQL and a redirected answer change nothing.
- **The bound:** past the setting, the answer stored longest ago leaves first. A 304 does not make an answer younger.
  `0` keeps none. The table lives in memory and dies with the Layer.
- **Under `Login.Injected`:** a call that brings no token of its own is never remembered, since kalfa cannot see whose
  credential the app's HTTP client adds. A call with its own token is.
- **What it saves:** GitHub says a `304` for a correctly authorized request does not count against the primary rate
  limit. It promises nothing for reads with no token or for the secondary limits.

## What never shows the token

No URL, no span, no log line, no error and no property of one. No client span is made for GitHub's requests, so no span
holds a path or a query, and no trace header goes to GitHub.

## App and installation logins

`Login.App` and `Login.Installation` sign through GitHub's own `@octokit/auth-app` (8.3.1, pinned exact).

- **The check at build.** An App login sends one `GET /app`, and an installation login asks for its token once, when
  the Layer is built. A key that cannot sign stops it with `LoginFailed { cause: KeyRefused }` and sends nothing; a key
  or an App id GitHub refuses stops it with `LoginFailed { cause: ClientError }`.
- **The key** must be PKCS#8. In Node, auth-app turns PKCS#1 into PKCS#8 by itself; in a Worker it cannot, and the login
  fails with `KeyRefused`. No Node compatibility flag is needed in a Worker: auth-app signs with WebCrypto there.
- **Who each route goes as.** A route declared `auth: "app"` goes with the App's JWT. Every other route goes as the
  login: the App's JWT for an App login, the installation token for an installation login. A route declared
  `auth: "none"` and a call's own `token` go as they say.
- **The token is auth-app's.** auth-app signs each JWT (ten minutes long), asks for the installation token, keeps it 59
  minutes, and asks again after that, once for any number of calls at the same time. The client keeps no token of its
  own. A token GitHub revokes before then fails its calls with a 401 `ClientError`.
- **The token ask goes through this client.** It is sent with `GitHub.call`, so it gets the same address, headers,
  redirect rules, span and errors as any call, and the fake can answer it.
- **A token whose answer does not read is ended at once.** When GitHub's answer to the token ask holds a token but
  another field does not read, the login sends `DELETE /installation/token` with it, and fails with
  `LoginFailed { cause: Undecodable }`, however that revoke ends.
- **Clock skew.** When GitHub refuses a request sent with the App's JWT because the JWT's time is off by its clock (its
  `iat` and `exp` texts, at any status of 400 or more), the request is signed again on GitHub's clock, read from the
  reply's `date` header, and sent once more. With no `date` that reads, the call fails with GitHub's own `ClientError`.
  The difference is not kept.
- **A new token's first 401.** A request sent with the installation token that gets a 401 is sent again with the same
  token after 1 s, then 2 s, then 3 s and so on, while each try starts within 5 seconds of the token's making: a new token
  may not have reached all of GitHub's servers. After the last try the call fails with GitHub's own 401. A call's own
  `token` and an `auth: "none"` route are never sent again.
- **What never shows:** no form of the key, a JWT or an installation token is in an error, a span or a log line.
