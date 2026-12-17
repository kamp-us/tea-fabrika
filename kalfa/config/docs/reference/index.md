# Reference

The facts of the package, for looking up while you work. Each page mirrors one entry point or one set of rules.

## The entry points

| Import                     | Page                               | Holds                                                                                                                               |
| -------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `@kalfa/config`            | [`Setting`](setting.md)            | `make`, its combinators, `DurationText`, and the setting's types.                                                                   |
| `@kalfa/config`            | [`SettingGroup`](setting-group.md) | `make`, `layer`, `layerFromSnapshots`, `origins`, `snapshots`, `edit`, `set`, `remove`, `jsonSchema`, `reference`, and their types. |
| `@kalfa/config/Cli`        | [`config`](cli.md)                 | The `config` command and its subcommands, and `flags`, one flag per setting.                                                        |
| `@kalfa/config/JsonSchema` | [`JsonSchema`](json-schema.md)     | `rule`, a check written as JSON Schema.                                                                                             |

## The rules every entry point shares

- [Names, files and precedence](names-and-files.md): what the app's name picks, where each file is, which source wins,
  and how a setting's name becomes a field, a variable, a flag and a TOML key.
- [Errors](errors.md): `SettingsError`, its reasons, its place and its diagnostic codes.

## Not for outside use

The package also exports these older modules. Older callers use them while they move to the root entry.
They are not covered here and may change or go without notice.

| Import                                           | What it is                                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `@kalfa/config/App`                              | `App.make({ name, list })`, the older way to name an app and declare its settings.          |
| `@kalfa/config/Setting`                          | The older declaration, with `doc`, `scope`, `reload` and `since`. Not the root's `Setting`. |
| `@kalfa/config/Load`                             | `Load.load(group, { repo, home, flags, env, version })`, the older start.                   |
| `@kalfa/config/Sources`                          | The older sources and `Origin`.                                                             |
| `@kalfa/config/Toml`, `@kalfa/config/TomlParser` | The older TOML service and its layer.                                                       |
| `@kalfa/config/Codec`, `@kalfa/config/Files`     | The older file schemas and their error.                                                     |
| `@kalfa/config/Snapshot`                         | The older checked snapshot.                                                                 |
| `@kalfa/config/Reference`, `@kalfa/config/Print` | The older rows and report of a loaded snapshot.                                             |
| `@kalfa/config/JsonSchema` `make`, `format`      | The older schema writer, used by `Files`.                                                   |

`internal/` and test files are private: they are left out of the published entry points.
