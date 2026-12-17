# @kalfa/config

An app's settings, declared once with an Effect Schema. A program reads them through one layer, which loads them from
flags, the environment and two TOML files, checks every value, and keeps where each one came from. A wrong value stops
the start with a message that names the file, the line and the setting.

```ts
import { Setting, SettingGroup } from "@kalfa/config";
import { Schema } from "effect";

const port = Setting.make("service.port", Schema.Int).pipe(
  Setting.withDefault(3000),
  Setting.withDescription("The port the service listens on."),
);

const Demo = SettingGroup.make("demo", port);
// `yield* Demo` gives { port }, once `SettingGroup.layer(Demo, { version })` is provided.
```

## Install

`effect` is a peer dependency, 4.2 or later in 4.x: install it beside the package.

```sh
npm install @kalfa/config effect
```

The package imports no Node module, and its build checks that, so it is not tied to Node. It reads files through
Effect's `FileSystem` and `Path`, which your platform supplies. To read real files on Node, add `@effect/platform-node`
and provide its `NodeServices.layer`:

```sh
npm install @effect/platform-node
```

Its runtime dependencies are `@kalfa/diagnostics`, the TOML parser and serializer, and Ajv for JSON Schema rules.

## Entry points meant for outside use

| Import                     | What it gives                                                                                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kalfa/config`            | `Setting`, to declare a setting, and `SettingGroup`, to join settings, start them and read them.                                                            |
| `@kalfa/config/Cli`        | `config`, the `effect/cli` command that reads, sets and lists every setting of an app, and `flags`, one `effect/cli` flag per setting for your own command. |
| `@kalfa/config/JsonSchema` | `rule`, a check written as JSON Schema, for a rule no Effect check says.                                                                                    |

The package also exports older modules: `App`, `Setting`, `Sources`, `Toml`, `TomlParser`, `Codec`, `Files`,
`Reference`, `Print`, `Snapshot` and `Load`, and `JsonSchema`'s `make` and `format`. They serve older callers while
those move to the root entry, and are not meant for outside use. `internal/` and test files are private.

## Documentation

- [Tutorial](docs/tutorials/index.md): read your first setting from a file, then from the environment, then break it.
- [How-to guides](docs/how-to/index.md): declare settings, read one TOML table, hand a group to `@kalfa/github`, edit a
  file, start a Worker from snapshots, commit the editor's schema, mount the `config` command.
- [Reference](docs/reference/index.md): every export of the three entry points, the names and files, and the errors.
- [Explanation](docs/explanation/index.md): why a program reads settings only through its group, and why a value is
  plain data.
