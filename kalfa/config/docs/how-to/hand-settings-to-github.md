# How to give `@kalfa/github` its settings

`@kalfa/github` declares its own settings, and `GitHubLive.layer` takes their checked values. Your app joins those
settings into its own group, starts the group once, and hands the values over. Add `@kalfa/config` to your own
dependencies, since you import it directly.

## Join GitHub's settings into your group

`@kalfa/github/Settings` exports `all`: `github.api-url`, `github.web-url`, `github.poll-interval`, `github.redirects`,
`github.longest-wait` and `github.remembered-answers`. Spread it into your group beside your own settings:

```ts
import { Setting, SettingGroup } from "@kalfa/config";
import * as GitHubSettings from "@kalfa/github/Settings";
import { Schema } from "effect";

const refreshSeconds = Setting.make("dashboard.refresh-seconds", Schema.Int).pipe(
  Setting.withDefault(300),
  Setting.withDescription("How often a widget asks for new data, in seconds."),
);

export const Dashboard = SettingGroup.make("dashboard", refreshSeconds, ...GitHubSettings.all);
```

Each of GitHub's settings has a default, so the group starts with no file at all. The keys go in a `[github]` table of
the app's file, as `api-url = "https://<host>/api/v3"` and `web-url = "https://<host>"` for GitHub Enterprise Server.

## Hand the values to the live layer

Yielding the group gives an object with `apiUrl`, `webUrl`, `pollInterval`, `redirects`, `longestWait` and
`rememberedAnswers` among its fields, which
is what `GitHubLive.layer` takes as `settings`:

```ts
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";

const GitHubForDashboard = Layer.unwrap(
  Effect.map(Dashboard, (settings) =>
    GitHubLive.layer({ login: new GitHub.Login.Token({ token: Redacted.make(token) }), settings }),
  ),
).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(SettingGroup.layer(Dashboard, { version: "1.0.0" })),
);
```

The result is a `Layer<GitHub, SettingsError, FileSystem | Path>`: a wrong GitHub setting stops it with its file and
line, before any request is sent. `GitHubLive.layer` takes only values that passed their setting's check, so a plain
text in `settings` does not compile.

## Without a file system

In a Worker, start the group from the configuration's text instead of `SettingGroup.layer` over real files, as
[How to read one TOML table](read-one-table.md) shows. Swap the last `Layer.provide` for that layer.
