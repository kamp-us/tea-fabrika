# How to connect to GitHub

`@kalfa/codehost/github` answers the same services as the memory host, over `@kalfa/github`'s client. Your program does
not change: only the layer you provide does.

Install `@kalfa/github` beside this package; it is an optional peer that only this entry point needs. The example
below also imports `@kalfa/config`, so install that too:

```sh
npm install @kalfa/github @kalfa/config
```

Build `@kalfa/github`'s `GitHub` service as
[its own docs](https://github.com/kamp-us/tea-fabrika/tree/main/kalfa/github/docs) say.

## Read and write with the service's own login

`CodeHostGitHub.layer(settings)` sends every call with the login of the `GitHub` service it is given: a person's token,
an App's installation, or `@kalfa/github/test`'s fake.

```ts
import { AccessGrant, Settings } from "@kalfa/codehost";
import * as CodeHostGitHub from "@kalfa/codehost/github";
import { SettingGroup } from "@kalfa/config";
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import * as GitHubSettings from "@kalfa/github/Settings";
import { Effect, Layer, Redacted } from "effect";

// One settings group for your app, holding GitHub's settings and this package's.
const App = SettingGroup.make("app", ...GitHubSettings.all, ...Settings.all);

const host = Layer.unwrap(
  Effect.map(App, (settings) =>
    CodeHostGitHub.layer(settings).pipe(
      Layer.provide(
        GitHubLive.layer({
          login: new GitHub.Login.Token({ token: Redacted.make(token) }),
          settings,
        }),
      ),
    ),
  ),
);
```

`host` gives `CodeHost` and every writer. Provide your HTTP client and the settings group's layer under it, as for any
`@kalfa/github` layer.

## Act with an access grant instead

Ask for grants with `CodeHostGitHub.grants`, over a `GitHub` service logged in as the App (`GitHub.Login.App` or
`GitHub.Login.Installation`). Then read and write with one grant's secret through `CodeHostGitHub.granted`:

```ts
const asApp = GitHubLive.layer({
  login: new GitHub.Login.App({ appId, key: Redacted.make(pkcs8Pem) }),
  settings,
});

const grants = CodeHostGitHub.grants(settings).pipe(Layer.provide(asApp)); // AccessGrants
const withGrant = (grant: AccessGrant.AccessGrant) =>
  CodeHostGitHub.granted(grant, settings).pipe(Layer.provide(asApp));
```

- Under `granted`, each read and write is checked against the grant first. A grant that does not open it fails
  `HostRefused` with reason `grant`, and one that has run out fails `expired`. Nothing is sent then.
- A read needs `read`. A commit needs `push`. A comment on an issue needs `comment`, and one on a change request needs
  `read` and `comment`. Opening needs `open`, closing needs `close` (a close note included), and posting a check needs
  `postCheck`.
- `push` does not reach files under `.github/workflows/`: GitHub asks for a permission there that no action names, and
  a commit that changes one fails `HostRefused` with reason `denied`.

[How to ask for an access grant](ask-for-an-access-grant.md) covers the ask and its proof, and
[the GitHub reference](../reference/github.md) every route each call sends.

## Test without the real GitHub

Provide `@kalfa/github/test`'s fake `GitHub` service in place of the live one, and answer the routes your test reaches.
Most tests are simpler on the memory host:
[How to test your code against the memory host](test-with-the-memory-host.md).
