# `Login`

What the live Layer sends requests as, and the device flow that links a person's GitHub account. `Login` is a namespace of `@kalfa/github`: `GitHub.Login.Token` and so on.

```ts
type Login = Token | Injected | App | Installation;
```

| Login          | Requests go with                                     | Checked when the Layer is built |
| -------------- | ---------------------------------------------------- | ------------------------------- |
| `Token`        | `Authorization: Bearer <token>`                      | No                              |
| `Injected`     | No `Authorization` header: your HTTP client adds one | No                              |
| `App`          | The App's JWT                                        | Yes: one `GET /app`             |
| `Installation` | An installation token                                | Yes: one token ask              |

Under any login, a route declared `auth: "none"` goes with no token, and a call's own `token` goes as
`Authorization: Bearer <token>`. A route declared `auth: "app"` goes with the App's JWT under `App` and `Installation`,
and dies under `Token` and `Injected`, naming the route, before anything is sent.

## `Login.Token`

```ts
new GitHub.Login.Token({ token: Redacted.make(text) });
```

A plain token someone handed in, such as a person's own login. It is held as a `Redacted`, and nothing checks or sends
it when the Layer is built. A route declared `auth: "app"` dies under it, naming the route, before anything is sent.

## `Login.Injected`

```ts
new GitHub.Login.Injected();
```

No token at all: your app's HTTP client adds the credential, such as through an outbound proxy. A request goes with no
`Authorization` header, unless a call brings its own token. Nothing is checked or sent when the Layer is built. A route
declared `auth: "app"` dies under it, as under a plain token. See
[How to call GitHub through a proxy](../how-to/call-github-through-a-proxy.md).

## `Login.App`

```ts
new GitHub.Login.App({ appId: 123456, key: Redacted.make(pkcs8Pem) });
```

The App itself: requests go with its JWT, signed with its key.

| Field   | Type               | Rule                                                                      |
| ------- | ------------------ | ------------------------------------------------------------------------- |
| `appId` | `number`           | A whole number above 0: the id on the App's settings page.                |
| `key`   | `Redacted<string>` | The App's private key as PKCS#8 PEM text (`-----BEGIN PRIVATE KEY-----`). |

## `Login.Installation`

```ts
new GitHub.Login.Installation({ appId, key, installationId, repositories?, permissions? })
```

One installation of the App: requests go with an installation token, narrowed when asked.

| Field            | Type                              | Rule                                                                   |
| ---------------- | --------------------------------- | ---------------------------------------------------------------------- |
| `appId`, `key`   | as for `App`                      |                                                                        |
| `installationId` | `number`                          | A whole number above 0.                                                |
| `repositories`   | non-empty list of names           | Optional. Narrows the token to these repositories. Left out, not sent. |
| `permissions`    | `Login.Permissions`, at least one | Optional. Narrows the token to these permissions. Left out, not sent.  |

An empty list, an empty set of permissions, an unknown permission and a level GitHub does not give it cannot be built.

## `Login.Permissions`

A Schema of every permission an installation token may be narrowed to, each optional, with the levels GitHub's
description gives it (`app-permissions` in `@octokit/openapi-types`). Most take `"read"` or `"write"`. These differ:

| Permission                                                                                                                         | Levels                         |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `repository_projects`, `organization_custom_properties`, `organization_projects`, `enterprise_custom_properties_for_organizations` | `"read"`, `"write"`, `"admin"` |
| `organization_events`, `organization_plan`                                                                                         | `"read"`                       |
| `workflows`, `profile`                                                                                                             | `"write"`                      |

`variables` is not in the pinned description; the package takes it as `"read"` or `"write"`.

How the App and installation logins sign, keep and renew their tokens is in
[the live Layer's reference](./live.md#app-and-installation-logins).

## `Login.deviceFlow`

```ts
deviceFlow({ clientId, scope? }): Stream<ShowCode | LoggedIn, GitHubError | RateLimited | DeviceFlowEnded, GitHub>
```

GitHub's device flow ([RFC 8628](https://www.rfc-editor.org/rfc/rfc8628)) for your App's client id. The stream gives
`ShowCode` once, then `LoggedIn` once, and ends.

1. It sends `POST /login/device/code` to `github.web-url`, with `scope` only when given, and gives `ShowCode`. No poll
   goes before you pull the next item.
2. It waits GitHub's `interval` (5 seconds when GitHub names none), then sends `POST /login/oauth/access_token`.
3. `authorization_pending`: wait and ask again. `slow_down`: the interval becomes the larger of itself plus 5 seconds and
   the interval GitHub's answer names, for every later poll.
4. A token: it gives `LoggedIn` and ends.

| How it ends                                           | Failure                                                                                 |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------- |
| The code ran out, or GitHub says `expired_token`      | `DeviceFlowEnded { reason: "Expired" }`, at the expiry. No request goes at or after it. |
| GitHub says `access_denied`                           | `DeviceFlowEnded { reason: "Denied" }`                                                  |
| Any other OAuth code, such as `device_flow_disabled`  | `GitHubError` with a `ClientError`: `errors` is the code, `status` GitHub's (often 200) |
| A 4xx, a 5xx, no answer, an answer that does not read | `GitHubError`, as `call` gives it, named by the route text                              |
| A rate limit past `github.longest-wait`               | `RateLimited`                                                                           |

GitHub's OAuth answers read the same with a 200, as GitHub sends them, and with a 400, as the RFC does. A rate limit on a
poll is waited out only when the poll would go again before the code's expiry; when it would go at or after it, the flow
waits for the expiry and ends `Expired`. Nothing is sent again after a connection fails. The stream runs in the span `github.deviceFlow`, with `kalfa.github.polls`,
`kalfa.github.slow_downs`, and `kalfa.github.ended` (`expired` or `denied`) when it ended that way. Each request is a
child `github.call`. No code, token, client id, scope or address goes on a span, and none keeps a value or a failure
cause, so GitHub's words for a refusal are on no span. The flow's span fails when the flow does, ends interrupted when the
flow is cut short, and is a success when your code stops early or fails after it.

This package writes no device code, user code, token, client id or scope into an error. A `ClientError` holds GitHub's own
words for a refusal as it sent them, and they may quote anything. A `RateLimited` holds what GitHub's reply says of the
limit: which one, until when, how long to wait, and the resource. An answer that does not read fails with a fixed message.
See [How to link a person's GitHub account](../how-to/link-a-user-with-the-device-flow.md).

| Value             | Fields                                                                             |
| ----------------- | ---------------------------------------------------------------------------------- |
| `ShowCode`        | `userCode`, `address` (GitHub's https `verification_uri`), `expiresAt`             |
| `LoggedIn`        | `tokens`: a `UserTokens`                                                           |
| `Lasting`         | `accessToken`, a `Redacted`                                                        |
| `Expiring`        | `accessToken`, `expiresAt`, `refreshToken` (always there), `refreshTokenExpiresAt` |
| `UserTokens`      | `Lasting` or `Expiring`, matched with `UserTokens.match`                           |
| `DeviceFlowEnded` | `reason`: `Expired` or `Denied`. No message and no cause.                          |

Each expiry is the Clock when GitHub's answer came, plus its `expires_in`.
