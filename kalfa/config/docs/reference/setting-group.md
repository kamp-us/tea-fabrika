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
layer(group, options: { version: string; repo?: string; here?: string; flags?: FlagValues<R> }): Layer<Identifier<App, R>, SettingsError, FileSystem | Path>
```

Starts the group once and provides it to every program that reads it. In order, it:

1. reads the repo configuration: `<repo>/.<app>/<app>.toml`, then the same file of each folder down to `here`;
2. checks each file's minimum version, `<app>-version`, against `version`;
3. checks each repo file whole;
4. finds, reads and checks the user configuration whole;
5. resolves each setting by [precedence](names-and-files.md#precedence).

| Option    | Is                                                                                                                                                                         |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version` | The running app's version. One that is not a version stops the program with a defect, not a `SettingsError`.                                                               |
| `repo`    | The folder that holds `.<app>/`. The current folder by default.                                                                                                            |
| `here`    | The folder the program ran in: `repo`, or a folder inside it. `repo` by default, so only the root's file is read. A `here` outside `repo` stops the program with a defect. |
| `flags`   | What a command's handler got for `flags(group)` from [`@kalfa/config/Cli`](cli.md#flagsgroup). No flag was given when left out.                                            |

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

| Function           | Answers                                                                                                                             | Needs                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `yield* group`     | `Values<R>`                                                                                                                         | the group's layer           |
| `origins(group)`   | `Effect<Origins<R>>`, where each value came from, by setting name                                                                   | the group's layer           |
| `snapshots(group)` | `Stream<Snapshot>`: the files now, then one more each time a taken change says something new: another value, or only another origin | the group's layer, `Digest` |

A snapshot holds the files as last taken, so a restart setting that changed in a file shows its new value, though the
running process keeps its start value. A refused change gives no snapshot. A snapshot holds the app's name, so one
app's snapshot is never read as another's.

An origin is one of:

```ts
{ _tag: "default" }
{ _tag: "flag", name: "--service.port" }
{ _tag: "env", name: "DEMO_SERVICE_PORT" }
{ _tag: "file", file: ".demo/demo.toml", line: 2 }
```

A live setting's origin follows its value.

## Editing

### `edit(group, text, file)`

```ts
edit(group, text: string, file: "repo" | "user"): Edit<R>
```

An `Edit` with two calls, each answering the new text or one `SettingsError`, and reading or writing no file:

| Call                  | Answers                                                                      |
| --------------------- | ---------------------------------------------------------------------------- |
| `set(setting, value)` | `Effect<string, SettingsError>`: the text with the value replaced, or added. |
| `remove(setting)`     | `Effect<string, SettingsError>`: the text without the key, or the same text. |

Before the change, the setting must be the group's, the file one its scope allows, and the value one its schema takes.
The whole text must pass the start's check, with this setting's old value left out. After the change, the new text must
hold only that one change. Each call runs in the span `config.edit` with `kalfa.config.app`, `kalfa.config.setting` and
`kalfa.config.file`.

How the text changes:

- Only the value's own text is replaced, so every comment, space and line break stays.
- A key the file lacks goes on a line of its own at the end of its table, or under a new header at the end.
- `remove` takes out one `key = value`, and its comma in an inline table. A comment after it on the same line stays.
- A record written over several lines (under its own header, under the headers of its items, or by dotted keys) is
  compared key by key. A key that is the same keeps its lines, and a changed key has only its value replaced.
- A new item goes beside its siblings, under its own header when its siblings have one.
- An item that leaves takes its lines, the comments inside it, and the comment lines right above its header. A comment
  with a blank line between it and the header stays.
- An array is replaced whole, in the form it had. An inline array stays inline, and an array of `[[name]]` blocks comes
  back as blocks, with the comment lines above its first block kept.

### `set(group, setting, value, file, options?)` and `remove(group, setting, file, options?)`

```ts
set(group, setting, value, file, options?: { repo?: string }): Effect<void, SettingsError, FileSystem | Path>
remove(group, setting, file, options?: { repo?: string }): Effect<void, SettingsError, FileSystem | Path>
```

The same edit on the file on disk. `repo` is the folder that holds `.<app>/`, the current folder by default. The user
file is `$<APP>_HOME/<app>.toml`, else `$HOME/.<app>/<app>.toml`. Errors name a file as the start does, never by an
absolute path.

- **A lock file.** The new text goes into `<file>.lock`, made empty and only if none is there. A second change to the
  same file fails `write` at once. After a crash, a stale lock blocks every change to that file until a person removes
  it, and the message says which file.
- **One rename.** The lock is renamed over the file, so a reader never sees half a file. A failed write or rename leaves
  the file as it was and no lock behind. The call removes only a lock it made.
- **A link is followed** to its target, so a file kept in a dotfiles folder and linked into the home folder stays a link.
- **No change, no write.** A value the file already holds, or a key it lacks, renames nothing and leaves no lock.
- **The folder.** A set makes `.<app>/` when it is missing, and no folder above it: a missing parent fails `write`. A
  `$<APP>_HOME` that names a folder that is not there fails `write` too. A set that fails after it made `.<app>/` takes
  the folder away again, but only while it is empty. A remove of a file or folder that is not there succeeds and writes
  nothing.
- **No home.** With neither `$<APP>_HOME` nor `HOME`, there is no user configuration: a set fails `write`, and a remove
  has nothing to take out.
- **Reasons.** A file that exists and cannot be read fails `read`. The file or its lock that cannot be written fails
  `write`. Every other fault is the edit's, with its own reason and line.

Each call ends one span, `config.set` or `config.remove`, with `kalfa.config.app`, `kalfa.config.setting`,
`kalfa.config.file` and `kalfa.config.changed`. No value and no file text goes in it.

## Documents

| Function                  | Answers                                                                                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `jsonSchema(group, file)` | The editor's JSON Schema of the `"repo"` or `"user"` file, as committed text. Throws an `Error` for a setting whose schema has no exact JSON Schema form. |
| `reference(group)`        | The Markdown reference: one section per setting, by name, ending in one line break.                                                                       |

- `jsonSchema` holds the settings the file's scope allows, each with its description and encoded default, and refuses
  any other key. The repo's also holds `<app>-version`, as a pattern that reads a version as a start does: each number
  up to the largest safe integer. The text is two-space JSON with one final line break, the same for a group with its
  settings in another order.
- A group of checks is written by its members. A check given its own `toJsonSchema` is refused.
- `reference` gives each setting its description and a table of its files, variable, flag, default and when a change
  applies. A file-only setting says `none: file-only` for its variable and flag, and a required one says
  `none: required` for its default.
- For a group with a live setting, both hold the quiet window, `config.watch.debounce`.
- Both are made from the declarations alone, never from a loaded value.

## Types

| Type                   | Is                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| `SettingGroup<App, R>` | A group: an `Effect<Values<R>, never, Identifier<App, R>>` with `app` and `settings`.                         |
| `Identifier<App, R>`   | What a program that reads the group needs: the group's layer.                                                 |
| `Values<R>`            | Each setting's value under the last word of its name, hyphens joined: `delivery.branch-wait` is `branchWait`. |
| `Read<S>`              | One setting's value in `Values`: the plain value, or a `Live` for a live setting.                             |
| `Live<A>`              | An `Effect<A>` for the value now, with `changes`, a `Stream<A>` of the value now and each new value.          |
| `Origins<R>`           | Each setting's origin, by setting name.                                                                       |
| `Snapshot`             | `{ app, values, origins, hash }`, plain JSON. `hash` is the SHA-256 of the values.                            |
| `FlagValues<R>`        | What a command's handler gets for `Cli.flags(group)`, to pass as `layer`'s `flags`.                           |
| `Edit<R>`              | What `edit` answers.                                                                                          |
| `SettingsError`        | The one error. See [errors](errors.md).                                                                       |
