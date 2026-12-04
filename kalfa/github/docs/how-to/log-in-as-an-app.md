# How to log in as a GitHub App

Use `GitHub.Login.App` to send requests as the App itself, or `GitHub.Login.Installation` to send them as one
installation of it. Your app fetches the App's private key from wherever it keeps secrets and hands it in: the package
reads no file and no store.

This page assumes `settings` are the GitHub settings your app already checked, as in
[How to build the live Layer on your app's own HTTP client](./use-your-own-http-client.md#join-githubs-settings-into-your-group).

## Convert the key to PKCS#8 once

GitHub hands out the key as PKCS#1 text (`-----BEGIN RSA PRIVATE KEY-----`). The login takes PKCS#8
(`-----BEGIN PRIVATE KEY-----`). In Node a PKCS#1 key still works, but in a Worker it fails with `KeyRefused`. Convert it
once, and store the result:

```sh
openssl pkcs8 -topk8 -nocrypt -in app.pem -out app.pkcs8.pem
```

## Build the login

```ts
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import { Redacted } from "effect";

// The App: its id from its settings page, and its private key as PKCS#8 PEM text.
const app = new GitHub.Login.App({ appId: 123456, key: Redacted.make(pkcs8Pem) });

// One installation, narrowed to one repository and two permissions. Leave either out, and it is not sent.
const bot = new GitHub.Login.Installation({
  appId: 123456,
  key: Redacted.make(pkcs8Pem),
  installationId: 678,
  repositories: ["hello-world"],
  permissions: { issues: "write", contents: "write" },
});

// Fails with GitHubError { reason: LoginFailed } when GitHub refuses the key or the App id.
const live = GitHubLive.layer({ login: bot, settings });
```

Provide your HTTP client under `live`, as for any login. The Layer checks the login when it is built: an App login
sends one `GET /app`, and an installation login asks for its token once. So a wrong key or App id stops your app at
the start, not at its first call.

## Call a route only the App may call

Some routes, such as `GET /repos/{owner}/{repo}/installation`, take only the App's own JWT. Declare them with
`auth: "app"`. They go as the App under either login, and take no token of a call's own.

```ts
import * as GitHub from "@kalfa/github";
import { Schema } from "effect";

const FindInstallation = GitHub.route("GET /repos/{owner}/{repo}/installation", {
  auth: "app",
  success: Schema.Struct({ id: Schema.Int }),
});
```

Under a plain token or `Login.Injected`, such a route dies before anything is sent, naming the route: neither login
holds a key to sign with.

## If the login fails

- **`LoginFailed { cause: KeyRefused }`**: the key could not sign. Its message says why, such as a key that is not
  PKCS#8 in a Worker. Nothing was sent.
- **`LoginFailed { cause: ClientError }` with status 401**: GitHub refused the key or the App id. Check that the key
  belongs to the App with that id.
- **`RateLimited` at build**: GitHub said to wait. The check at build does not wait, so start again later.

## See also

- [How to ask for a narrowed installation token](./ask-for-a-narrowed-token.md), for a new token per task.
- [The `Login` reference](../reference/Login.md), for each login's fields and every permission.
- [The live Layer's reference](../reference/live.md#app-and-installation-logins), for how tokens are signed, kept and
  renewed.
