# `@kalfa/github/AccessToken`

The ask for one installation token, narrowed to some repositories and some permissions, as one ordinary operation you
run with `GitHub.call`. It is its own entry point, apart from `Login`, because the root re-exports `Login`, so a route
declared there would load before `route` exists.

```ts
import { AccessToken, read, RevokeToken } from "@kalfa/github/AccessToken";
```

## `AccessToken`

```ts
AccessToken: Route<"POST /app/installations/{installation_id}/access_tokens", ...>
```

Declared `auth: "app"`, so it goes as the App: the service must be logged in with `Login.App` or `Login.Installation`.
It takes no token of the call's own.

| Input                  | Type                                        | Rule                                  |
| ---------------------- | ------------------------------------------- | ------------------------------------- |
| `params.installation_id` | `number`                                  |                                       |
| `payload.repositories` | list of repository names                    | Optional. Left out, not sent, never as `null`. |
| `payload.permissions`  | [`Login.Permissions`](./Login.md#loginpermissions) | Optional. Left out, not sent.  |

The call gives [`Issued`](#issued).

## `Issued`

A Schema of GitHub's answer, read only as far as its token: `token` as a `Redacted` from the moment it is read, and
`expires_at`, `permissions`, `repository_selection`, `repositories` and `single_file` as GitHub sent them, unread. So the
caller holds the token, and can end it, even when the rest does not read.

## `read`

```ts
read(issued: Issued): Effect<Answer, GitHubError>
```

Reads the rest of an issued token's answer, and gives it whole as [`Answer`](#answer). A field that does not read fails
as the call would have: a `GitHubError` of the token route, with an `Undecodable` answer whose cause is the
`SchemaError`. The decoder is never handed the token, so no failure holds it.

## `Answer`

A Schema of GitHub's whole answer to a token ask:

| Field                  | Type                                       | There when            |
| ---------------------- | ------------------------------------------ | --------------------- |
| `token`                | `Redacted<string>`                         | Always.               |
| `expires_at`           | an instant (`DateTime.Utc`)                | Always.               |
| `permissions`          | `unknown`, read whole                      | GitHub sent it.       |
| `repository_selection` | `"all"` or `"selected"`                    | GitHub sent it.       |
| `repositories`         | list of `{ id, name, full_name }`          | GitHub sent it.       |
| `single_file`          | `string`                                   | GitHub sent it.       |

`permissions` is `unknown` so a caller decodes it with its own Schema, and a permission GitHub adds later is seen. Its
encoded form is GitHub's JSON again.

## `RevokeToken`

```ts
RevokeToken: Route<"DELETE /installation/token", ...>
```

Ends the installation token it is sent with, before it expires. Send it with that token as the call's own:
`GitHub.call(RevokeToken, {}, { token })`. GitHub answers 204, and 401 for a token it takes no more.

The client keeps no token this entry point gives, and never renews one.
