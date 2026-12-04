# `SettingGroup`

```ts
import { SettingGroup } from "@kalfa/config";
```

Joins one app's settings into a group, starts them, and reads them. A group is an `Effect` that gives the values once
the group's layer is provided.

## Constructors

### `make(app, ...settings)`

```ts
make<const App extends string, const R extends ReadonlyArray<Setting.Any>>(app: App, ...settings: R): SettingGroup<App, R>
```

Throws an `Error` at module load, naming the settings, for:

- an app name that is not one lowercase word starting with a letter;
- a name word that is not lowercase letters and digits with single hyphens;
- a setting with no description;
- a default that is not plain data, or that its schema refuses;
- two settings with one name, one field or one environment variable, or a name and its own table;
- a name that is `<app>-version`, or whose variable is `<APP>_HOME`.

## Layers

### `layer(group, options)`

```ts
layer(group, options: { version: string; repo?: string; flags?: FlagValues<R> }): Layer<Identifier<App, R>, SettingsError, FileSystem | Path>
```

Starts the group once and provides it to every program that reads it. In order, it:

1. reads the repo configuration, `<repo>/.<app>/<app>.toml`;
2. checks the repo's minimum version, `<app>-version`, against `version`;
3. checks the repo configuration whole;
4. finds, reads and checks the user configuration whole;
5. resolves each setting by [precedence](names-and-files.md#precedence).

| Option | Is |
|---|---|
| `version` | The running app's version. One that is not a version stops the program with a defect, not a `SettingsError`. |
| `repo` | The folder that holds `.<app>/`. The current folder by default. |
| `flags` | What a command's handler got for `flags(group)`. No flag was given when left out. |

- It reads only the group's own keys. Every other key is left out, since another package of the app may own it.
- It fails with one `SettingsError`, the first fault. See [errors](errors.md).
- It reads environment variables through the current `ConfigProvider`.
- It runs in the span `config.layer` with the attribute `kalfa.config.app`. No value goes in the span.
- A group with a live setting also watches the folder of each file while the layer lives, and gets the restart setting
  `config.watch.debounce`, 100 milliseconds by default. A file quiet for that long is read again and checked whole. A
  refused file is logged as a warning and the last good values hold. A changed restart setting is logged once. A file
  that cannot be watched is logged once.

### `layerFromSnapshots(group, snapshots)`

```ts
layerFromSnapshots(group, snapshots: Stream<unknown, never, RS>): Layer<Identifier<App, R>, SettingsError, RS | Digest>
```

Starts the group from the stream's first item, for a process that cannot read files, and applies each later item.

- A first item that does not fit the group, or a stream that ends before one, fails with reason `snapshot`.
- A later item that does not fit is logged as a warning, and the last good values hold.
- A live setting gets each new value. A changed restart setting is logged as
  `<name> changed. It applies when <app> starts again.` and keeps its value and origin.
- A stream that ends after its first item is logged once.
- It reads no file and no environment. It runs in the span `config.layer`, and each later item in a root span
  `config.update`.

## Reading

| Function | Answers | Needs |
|---|---|---|
| `yield* group` | `Values<R>` | the group's layer |
| `origins(group)` | `Effect<Origins<R>>`, where each value came from, by setting name | the group's layer |
| `snapshots(group)` | `Stream<Snapshot>`: the files now, then one more each time a taken change says something new | the group's layer, `Digest` |

An origin is one of:

```ts
{ _tag: "default" }
{ _tag: "flag", name: "--service.port" }
{ _tag: "env", name: "DEMO_SERVICE_PORT" }
{ _tag: "file", file: ".demo/demo.toml", line: 2 }
```

A live setting's origin follows its value.

## Flags

### `flags(group)`

```ts
flags(group): Flags<R>
```

One optional `effect/cli` text flag per setting that is not file-only, named as the setting is, as `--service.port`,
with the setting's description as its help. Throws an `Error` for a setting whose name is a flag Effect's command line
keeps for itself, as `help` or `version`.

## Editing

### `edit(group, text, file)`

```ts
edit(group, text: string, file: "repo" | "user"): Edit<R>
```

An `Edit` with two calls, each answering the new text or one `SettingsError`, and reading or writing no file:

| Call | Answers |
|---|---|
| `set(setting, value)` | `Effect<string, SettingsError>`: the text with the value replaced, or added. |
| `remove(setting)` | `Effect<string, SettingsError>`: the text without the key, or the same text. |

Before the change, the setting must be the group's, the file one its scope allows, and the value one its schema takes.
The whole text must pass the start's check, with this setting's old value left out. After the change, the new text must
hold only that one change. Each call runs in the span `config.edit` with `kalfa.config.app`, `kalfa.config.setting` and
`kalfa.config.file`.

### `set(group, setting, value, file, options?)` and `remove(group, setting, file, options?)`

```ts
set(group, setting, value, file, options?: { repo?: string }): Effect<void, SettingsError, FileSystem | Path>
remove(group, setting, file, options?: { repo?: string }): Effect<void, SettingsError, FileSystem | Path>
```

The same edit on the file on disk, written through `<file>.lock` and one rename. `repo` is the current folder by
default. A value the file already holds, or a key it lacks, writes nothing. A remove of a missing file or folder
succeeds. Each call ends one span, `config.set` or `config.remove`, with `kalfa.config.app`, `kalfa.config.setting`,
`kalfa.config.file` and `kalfa.config.changed`.

## Documents

| Function | Answers |
|---|---|
| `jsonSchema(group, file)` | The editor's JSON Schema of the `"repo"` or `"user"` file, as committed text. Throws an `Error` for a setting whose schema has no exact JSON Schema form. |
| `reference(group)` | The Markdown reference: one section per setting, by name, ending in one line break. |

## Types

| Type | Is |
|---|---|
| `SettingGroup<App, R>` | A group: an `Effect<Values<R>, never, Identifier<App, R>>` with `app` and `settings`. |
| `Identifier<App, R>` | What a program that reads the group needs: the group's layer. |
| `Values<R>` | Each setting's value under the last word of its name, hyphens joined: `delivery.branch-wait` is `branchWait`. |
| `Read<S>` | One setting's value in `Values`: the plain value, or a `Live` for a live setting. |
| `Live<A>` | An `Effect<A>` for the value now, with `changes`, a `Stream<A>` of the value now and each new value. |
| `Origins<R>` | Each setting's origin, by setting name. |
| `Snapshot` | `{ app, values, origins, hash }`, plain JSON. `hash` is the SHA-256 of the values. |
| `Flags<R>` | The record `flags` answers. |
| `FlagValues<R>` | What a command's handler gets for those flags, to pass as `layer`'s `flags`. |
| `Edit<R>` | What `edit` answers. |
| `SettingsError` | The one error. See [errors](errors.md). |
