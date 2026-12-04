# How to ask for a narrowed installation token

Use `AccessToken` from `@kalfa/github/AccessToken` when a task needs its own installation token, narrowed to some
repositories and some permissions, and you want GitHub's whole answer. An installation login already asks for and
renews its own token; this is for a token you hand to something else, such as a job that runs on its own.

The call goes as the App, so the service must be logged in with `GitHub.Login.App` or `GitHub.Login.Installation`, as
in [How to log in as a GitHub App](./log-in-as-an-app.md).

## Ask for the token

```ts
import * as GitHub from "@kalfa/github";
import { AccessToken, read } from "@kalfa/github/AccessToken";
import { Effect } from "effect";

// POST /app/installations/678/access_tokens, sent as the App, with exactly the parts given.
const token = GitHub.call(AccessToken, {
  params: { installation_id: 678 },
  payload: { repositories: ["hello-world"], permissions: { issues: "write" } },
}).pipe(Effect.flatMap(read));
```

`repositories` and `permissions` are sent as given. Leave one out and it is not sent, so the token has what the
installation has.

## Read the answer

The call gives `Issued`: the token as a `Redacted`, and every other field as GitHub sent it, unread. So you hold the
token even if the rest does not read. `read` then reads the rest: `expires_at` as an instant, and GitHub's own
`permissions`, `repository_selection` and `repositories` when it sends them.

`permissions` comes back whole, as `unknown`. Decode it with your own Schema, so a permission GitHub adds later is
seen, not dropped.

## End a token you will not use

The client keeps no token it gives and never renews one. When you are done with a token before it expires, end it with
`RevokeToken`, sent with that token as the call's own:

```ts
import * as GitHub from "@kalfa/github";
import { RevokeToken } from "@kalfa/github/AccessToken";
import type { Redacted } from "effect";

const revoke = (token: Redacted.Redacted<string>) => GitHub.call(RevokeToken, {}, { token });
```

GitHub answers 204, and 401 for a token it no longer takes.

## See also

- [The `@kalfa/github/AccessToken` reference](../reference/AccessToken.md).
