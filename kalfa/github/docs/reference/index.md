# Reference

The reference describes every export of the package's six entry points: its name, its shape and the rules it holds.
It is for looking things up while you work. To learn the package, start with the
[tutorial](../tutorials/first-call.md); for a task, see the [how-to guides](../how-to/index.md).

## The entry points

| Import                      | Page                            | Exports                                                                                                                                                                                                                                                                                                                       |
| --------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kalfa/github`             | [GitHub](./GitHub.md)           | `route`, `call`, `pages`, `watch`, `GraphQL`, `apiVersion`, `GitHub`, `Login`, `refusedBy`, `Method`, `Auth`, `DeviceFlowRequest`, and the types `Route`, `RouteName`, `AnyRoute`, `Input`, `Success`, `Services`, `CallOptions`, `Pageable`, `Watchable`, `WatchOptions`, `Request`, `GraphQLRequest`, `Reply`, `QueryValue` |
| `@kalfa/github`             | [Errors](./errors.md)           | `GitHubError`, `ClientError`, `ServerError`, `Unavailable`, `Undecodable`, `LoginFailed`, `KeyRefused`, `GraphQLErrors`, `RateLimited`                                                                                                                                                                                        |
| `@kalfa/github`             | [Login](./Login.md)             | `Login.Token`, `Login.Injected`, `Login.App`, `Login.Installation`, `Login.Permissions`, `Login.deviceFlow`, `Login.ShowCode`, `Login.LoggedIn`, `Login.Lasting`, `Login.Expiring`, `Login.UserTokens`, `Login.DeviceFlowEnded`, and the type `Login.Login`                                                                   |
| `@kalfa/github/live`        | [live](./live.md)               | `layer`                                                                                                                                                                                                                                                                                                                       |
| `@kalfa/github/Settings`    | [Settings](./Settings.md)       | `apiUrl`, `webUrl`, `pollInterval`, `redirects`, `longestWait`, `all`, `ApiUrl`, `WebUrl`, `PollInterval`, `Redirects`, `LongestWait`, and the type `Values`                                                                                                                                                                  |
| `@kalfa/github/AccessToken` | [AccessToken](./AccessToken.md) | `AccessToken`, `read`, `RevokeToken`, `Issued`, `Answer`                                                                                                                                                                                                                                                                      |
| `@kalfa/github/Webhook`     | [Webhook](./Webhook.md)         | `event`, `verify`, `WebhookRefused`                                                                                                                                                                                                                                                                                           |
| `@kalfa/github/test`        | [test](./test.md)               | `answer`, `refuse`, `pages`, `answerDeviceFlow`, `layer`, `httpClient`, and the types `Asked`, `Answered`, `StatusOption`, `Status4xx`, `Answer`, `GraphQLAnswer`, `DeviceFlowAnswer`, `App`, `Client`                                                                                                                        |

The package has no other entry point. `@kalfa/github/package.json` is exported for tools that read the manifest.
`internal/` and the test files are private.

## The rules every entry point shares

- [Where the types come from](./types.md): the pinned version of GitHub's description, the API date it describes, and
  the 17 routes checked only at run time.

## Words

| Word              | Meaning                                                                                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Route text        | A route as GitHub's description writes it: the method in capitals, one space, the path with `{name}` parts.                                                                 |
| Operation         | A route declared with `route`, with the parts the caller reads and sends.                                                                                                   |
| Description       | GitHub's OpenAPI description of its REST API, as `@octokit/openapi-types` gives it.                                                                                         |
| Login             | What the live Layer sends requests as: a plain token, none (`Injected`), the App, or one installation.                                                                      |
| Longest wait      | `github.longest-wait`: how long one request may wait out rate limits, in all.                                                                                               |
| Stand-in          | `GitHubTest.httpClient`, a fake HTTP client under the live Layer.                                                                                                           |
| Remembered answer | A GET's reply the live client kept, and gives again when GitHub answers `304 Not Modified`. _Avoid_: cache hit, snapshot, cached value.                                     |
| ETag              | GitHub's tag for one version of an answer, sent back as `If-None-Match`. _Avoid_: hash, version number.                                                                     |
| Watch             | A Stream of one GET's answers: the first at once, then each one that differs from the one before, read again every interval. _Avoid_: subscription, poller, listener, feed. |
