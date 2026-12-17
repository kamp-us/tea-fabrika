# `config`

```ts
import { config, flags } from "@kalfa/config/Cli";
```

## `config(app, groups, options)`

```ts
config<const App extends string>(
  app: App,
  groups: ReadonlyArray<SettingGroup.SettingGroup<NoInfer<App>, ReadonlyArray<Setting.Any>>>,
  options: { readonly version: string; readonly repo: string },
): Command.Command<"config", Record<never, never>, Record<never, never>, SettingsError, FileSystem | Path>
```

An `effect/cli` command named `config`, over every setting of every group given, joined.

| Argument          | Is                                                                                            |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `app`             | The app's name. Every group must be this app's.                                               |
| `groups`          | Every group of the app. A key no group names is refused as `unknown`.                         |
| `options.version` | The running app's version, checked against the repo's minimum.                                |
| `options.repo`    | The folder that holds `.<app>/`. The command reads no other folder, the current one included. |

Throws an `Error` when a group is another app's, or when two groups declare settings with one name, a value and its
table, or one environment variable. Two groups may share a field name.

## Subcommands

| Subcommand                               | Prints                                                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `get <name>`                             | The value as one line of JSON, as `"owner"`.                                                                  |
| `set <name> <value> [--file repo\|user]` | Nothing.                                                                                                      |
| `remove <name> [--file repo\|user]`      | Nothing.                                                                                                      |
| `list`                                   | Every setting: its value as JSON, where it came from, `live` or `restart` (and `file-only`), its description. |
| `schema [--file repo\|user]`             | `SettingGroup.jsonSchema` of the joined settings. The repo's when `--file` is left out.                       |
| `reference`                              | `SettingGroup.reference` of the joined settings.                                                              |

- `set` reads `<value>` as an environment variable's text is read. A value the schema refuses fails before any file is
  touched, and the error never holds the text.
- `set` and `remove` change the file `--file` names, else the first file the setting may be set in, with the same edit
  as `SettingGroup.edit`. A file left unchanged is not written.
- `get` and `list` read as a start reads, with the strict check: a key no group names fails `unknown`, with the nearest
  name. Their faults end `<app> would not start with these settings.`
- `set` and `remove` keep the same strict check, so a file that holds a key no group names is not edited until it is
  fixed.
- A typed name that is no setting fails `unknown`, with the nearest name when one is within two edits.
- Each text is built whole and printed once, so a failed run prints nothing.
- Each run is a span `config.<subcommand>` with `kalfa.config.app`, and `kalfa.config.setting` once a typed name is
  found. No value goes in a span. `set` and `remove` also end the disk call's span, `config.set` or `config.remove`.

## `flags(group)`

```ts
flags<App extends string, R extends ReadonlyArray<Setting.Any>>(group: SettingGroup.SettingGroup<App, R>): Flags<R>
```

One optional `effect/cli` text flag per setting that is not file-only, for the app's own command.

- Each flag is named as its setting is, as `--service.port`, with the setting's description as its help.
- A group with a live setting also gets `--config.watch.debounce`, the quiet window.
- The handler gets each flag's text, or none when the person did not give it: hand that to `SettingGroup.layer` as its
  `flags`.
- Throws an `Error` for a setting whose name is a flag Effect's command line keeps for itself, as `help` or `version`.

`flags` lives here and not on `SettingGroup`, so a Worker that imports `@kalfa/config` loads no command-line code.

## Types

| Type       | Is                                                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| `Flags<R>` | The record `flags` answers: one optional flag per setting a flag may set, by setting name. A file-only setting has no key. |
