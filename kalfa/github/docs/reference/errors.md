# Errors

A call fails with `GitHubError`, or with `RateLimited`. All of them are exported from `@kalfa/github`, and each is a
`Schema.TaggedError`, so it encodes and decodes.

## `GitHubError`

```ts
class GitHubError {
  operation: string;
  reason: ClientError | ServerError | Unavailable | Undecodable | LoginFailed | GraphQLErrors;
}
```

`operation` is the route text, or the GraphQL operation's name. `reason` says why the call failed.

`GitHubError` has no `message` and no `cause` of its own: read `reason`. Why is in
[About keeping a token out of sight](../explanation/about-keeping-tokens-out.md#an-error-with-no-message-of-its-own).

## The reasons

### `ClientError`

GitHub answered 4xx.

| Field              | Type                                  | There when            |
| ------------------ | ------------------------------------- | --------------------- |
| `status`           | `number`                              | Always.               |
| `message`          | `string`                              | GitHub's body had it. |
| `documentationUrl` | `string`                              | GitHub's body had it. |
| `errors`           | a list of objects or texts, or a text | GitHub's body had it. |

Each field is read on its own, so a field of another kind never hides the others. A 403 or 429 that GitHub marks as a
rate limit is not a `ClientError`: it is `RateLimited`.

### `ServerError`

GitHub answered 5xx. `status` is the status. `mayHaveApplied` is `true` for a write, which GitHub may have carried out
before it failed, and `false` for a read.

### `Unavailable`

The request got no answer at all: the connection failed, or the body could not be read. It comes from a live client,
never from `call` alone. `mayHaveApplied` is `true` for a write that left, and `false` for a read and for a request that
never left. `cause` is the failure under the HTTP client's error, never that error itself, which holds the request's
headers.

### `Undecodable`

| Field     | Meaning                                                                                                          |
| --------- | ---------------------------------------------------------------------------------------------------------------- |
| `side`    | `input`: the input could not be encoded, and nothing was sent. `answer`: the answer could not be read.           |
| `message` | The path and what was expected. It holds no value.                                                               |
| `cause`   | The `SchemaError` that said so. Absent when nothing failed to decode, such as a status the client does not read. |

A query value a URL cannot carry, such as a `null` or an object, is an `input` refusal. So is a token a header cannot
carry. The `cause` may quote a value, so treat it as private.

### `LoginFailed`

The App or installation login failed, when the Layer was built or when a token had to be asked for again.

- `login` is `"app"` or `"installation"`.
- `cause` is `KeyRefused` when the key could not sign, or the token route's own `ClientError`, `ServerError`,
  `Unavailable` or `Undecodable`. A wrong App id or a key of another App is a `ClientError` with status 401, as GitHub
  answers it. An `Undecodable` here keeps its `message` and drops its `cause`, which would hold the token.
- The `GitHubError`'s `operation` is the route the check sent at build, and the caller's route at a later call.

### `KeyRefused`

`@octokit/auth-app` could not sign with the App's key. `message` is auth-app's own text, which names the format and
holds no part of the key. In a Worker, a PKCS#1 key fails here, and the message says only PKCS#8 is taken.

### `GraphQLErrors`

GitHub returned one or more GraphQL errors, even if the reply also carried data. `errors` is a non-empty list, in
order, of `{ message, type?, path? }`.

## `RateLimited`

GitHub said to wait, on a 403 or 429. The live client and the fake read it from the reply.

| Field       | Meaning                                                                                                                                                                                                                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `operation` | The route text, or the GraphQL operation's name.                                                                                                                                                                                                                                                                    |
| `limit`     | `secondary` when the message names a "secondary rate"; `primary` when `x-ratelimit-remaining` is `0`; `secondary` again for a `retry-after` alone or any 429.                                                                                                                                                       |
| `until`     | A diagnostic time, not a deadline on your host. For a primary limit: `x-ratelimit-reset`, else `retry-after`, else one minute from now. For a secondary one: `retry-after`, else the reset when the limit is spent, else one minute. Never before the reply.                                                        |
| `wait`      | Optional. How long to wait from the reply, with a one-second margin, from the later of the reply's advice, measured against the reply's own `Date`. Absent only when the reply names a time to wait until, with no number of seconds and no `Date` to measure against. A reply with no time at all gets one minute. |
| `resource`  | `x-ratelimit-resource`, there only when GitHub sent one.                                                                                                                                                                                                                                                            |

A 403 that only says "API rate limit exceeded" in its message, with no header, stays a `ClientError`.

**Waiting.** The live client and the fake send the same request again only while the time since the first limit,
measured on the monotonic clock, plus the next wait fits `github.longest-wait`. A wait that would pass it fails at once
with the last `RateLimited`, with no sleep. Only the limited request is sent again: one page of `pages`, never the pages
before it. The live client waits above the login, so each resend goes with the login's current token. An App or
installation login's own check, when the Layer is built, does not wait: a limit there fails the Layer with `RateLimited`
at once. Nothing but a rate limit is sent again this way.
