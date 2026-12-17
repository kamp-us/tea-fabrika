# How to read one TOML table and fail naming the key

Use this when your program holds its configuration as text and has no file system to read, as a Cloudflare Worker does.
The group's layer reads the text as the app's repo configuration, checks every value against its schema, and stops
with a message that names the key and its line.

Say the text is:

```toml
[dashboard]
refresh-seconds = 300
undo-shown = 50
```

## Declare the table's keys

Each key of the table is one setting, named `<table>.<key>`. The app's name picks the file name the messages show,
`.<app>/<app>.toml`:

```ts
import { Setting, SettingGroup } from "@kalfa/config";
import { Schema } from "effect";

const refreshSeconds = Setting.make(
  "dashboard.refresh-seconds",
  Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 3600 })),
).pipe(
  Setting.withDefault(300),
  Setting.withDescription("How often a widget asks for new data, in seconds."),
);

const undoShown = Setting.make(
  "dashboard.undo-shown",
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 })),
).pipe(
  Setting.withDefault(50),
  Setting.withDescription("How many undo steps the history pane shows."),
);

export const Dashboard = SettingGroup.make("dashboard", refreshSeconds, undoShown);
```

## Start the group from the text

Give the layer a file system that answers every read with your text, Effect's `Path`, and an empty environment:

```ts
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";

const fromText = (text: string) =>
  SettingGroup.layer(Dashboard, { version: "1.0.0", repo: "/" }).pipe(
    Layer.provide([
      FileSystem.layerNoop({ readFileString: () => Effect.succeed(text) }),
      Path.layer,
      ConfigProvider.layer(ConfigProvider.fromUnknown({})),
    ]),
  );

const settings = Effect.provide(Dashboard, fromText(text)); // { refreshSeconds: 300, undoShown: 50 }
```

- The empty environment means no `HOME`, so there is no user configuration, and no variable sets a value.
- To let the Worker's own variables set values, pass `ConfigProvider.fromEnvRecord(env)` instead. A variable is the
  app's name and then the setting's name, in capitals, so `dashboard.refresh-seconds` of the app `dashboard` is
  `DASHBOARD_DASHBOARD_REFRESH_SECONDS`.
- Keep these settings restart settings. A live setting makes the layer try to watch the file, which a file system that
  only answers reads cannot do: it logs a warning, and the values never change.

## Read the refusal

A wrong value fails the layer with one `SettingsError`. With `refresh-seconds = 5`, its `message` is:

```
.dashboard/dashboard.toml, line 2: dashboard.refresh-seconds is not a valid value. Expected a value between 10 and 3600.
  dashboard did not start.
```

A program reads the same facts as data, never from the message:

```ts
settings.pipe(
  Effect.catchTag("SettingsError", (error) => {
    error.reason; // "invalid"
    error.place; // { _tag: "repo", path: ".dashboard/dashboard.toml", line: 2 }
    error.diagnostic; // code "config/invalid", the fault as its message, the place, and a fixed hint
    return Effect.fail(error);
  }),
);
```

Text that is not TOML fails with reason `syntax` and its line. The [errors reference](../reference/errors.md) lists
every reason.

## A misspelled key is not an error here

The group reads only its own keys and leaves every other key out, since another package of the app may own it. So
`refresh-second = 60` is skipped, and the default holds. To catch a misspelled key, run the
[`config` command](mount-the-config-command.md)'s `list` over the text in a test or in CI: it joins every group of the
app and names a key no setting owns, with the nearest name.
