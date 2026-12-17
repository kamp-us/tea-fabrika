# `Login`

What the live Layer sends requests as. `Login` is a namespace of `@kalfa/github`: `GitHub.Login.Token` and so on.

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
