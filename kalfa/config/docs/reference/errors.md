# Errors

Every failure of the package is one `SettingsError`, a tagged error with `_tag: "SettingsError"`. It is exported from
`SettingGroup`.

## Fields

| Field        | Is                                                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `reason`     | Which problem, from the table below.                                                                                       |
| `fault`      | What is wrong, as one or more sentences, with no place and no closing.                                                     |
| `closing`    | The sentence that ends the message, as `demo did not start.`                                                               |
| `place`      | Where the fault is, as a `Diagnostic.Place` from `@kalfa/diagnostics/Diagnostic`. Left out only for a fault with no place. |
| `cause`      | The failure underneath, when there is one, held as a `Hidden.Cause` from `@kalfa/diagnostics/Hidden`.                      |
| `message`    | The text a person reads: a file's place, then `fault`, then `closing` on its own line.                                     |
| `diagnostic` | The carried diagnostic, or `undefined` when there is no place.                                                             |

A message never holds a value it refused, a secret or an absolute path.

## Reasons

| `reason`   | Means                                                                                                   | Diagnostic code          |
| ---------- | ------------------------------------------------------------------------------------------------------- | ------------------------ |
| `version`  | The repo configuration asks for a newer app than the one running.                                       | `config/version`         |
| `syntax`   | A file is not valid TOML.                                                                               | `config/syntax`          |
| `unknown`  | A name belongs to no setting.                                                                           | `config/unknown-setting` |
| `scope`    | The setting exists, but not in this place: another file, or a flag or variable for a file-only setting. | `config/scope`           |
| `invalid`  | A value the setting's schema refuses.                                                                   | `config/invalid`         |
| `missing`  | A required setting that no source sets.                                                                 | `config/missing`         |
| `read`     | A file or the environment could not be read.                                                            | `config/read`            |
| `edit`     | An edit cannot be made as one key, or the edited text would change other data.                          | `config/edit`            |
| `write`    | A file or its lock could not be written, or another change holds the lock.                              | `config/write`           |
| `snapshot` | A snapshot does not fit the group it was given to.                                                      | none                     |

An `invalid` message names the rule the value broke: the schema's title and description when it has them, else the
rule of the check that failed, else the type it expected. A `read` message says why the read failed, from the failure's
kind and its POSIX code, as `permission was denied (EACCES)`. A check's rule is its declared `message`, else its
`expected`; a text a filter returns when it runs is never said, since it may hold the value. A list written as
`[[name]]` blocks is placed at its first block's header, and a record written only by deeper `[a.b]` headers is placed at its first header, where `config list` printed line 0 before.

## Place

`place` has one of four kinds, told apart by `_tag`:

| `_tag`        | Fields                    | Example                                                |
| ------------- | ------------------------- | ------------------------------------------------------ |
| `repo`        | `path`, `line` when known | `{ _tag: "repo", path: ".demo/demo.toml", line: 2 }`   |
| `home`        | `path`, `line` when known | `{ _tag: "home", path: "~/.demo/demo.toml", line: 3 }` |
| `environment` | `name`                    | `{ _tag: "environment", name: "DEMO_SERVICE_PORT" }`   |
| `flag`        | `name`                    | `{ _tag: "flag", name: "--service.port" }`             |

A `missing` error points at the first file the setting may be set in, with no line, since that is where the fix goes.

## Diagnostic

`diagnostic` carries the reason's code, `fault` as its message, the `place`, and one fixed hint per reason. The hint
holds no app, value, path or login. Read it from any error with `Diagnostic.fromError` from
`@kalfa/diagnostics/Diagnostic`. A `snapshot` error, and an `unknown` error for a typed name in the
[`config` command](cli.md), carry none.

## Cause

`cause` is hidden because a platform error prints the path it failed on. No rendering shows it, and every codec,
`Schema.toCodecJson` included, writes it as `<redacted>`. Read it on purpose with `Redacted.value`.

## Closing sentences

The main ones:

| Closing                                                                        | Ends a fault of                                           |
| ------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `<app> did not start.`                                                         | a group's start                                           |
| `<file> was not changed.`, `The <repo or user> configuration was not changed.` | an edit, a set or a remove                                |
| `<app> would not start with these settings.`                                   | the `config` command's `get` and `list`                   |
| `Nothing was read.`, `Nothing was changed.`                                    | the `config` command, for a typed name that is no setting |

## Faults that are not a `SettingsError`

- `SettingGroup.make`, `flags` from `@kalfa/config/Cli`, `SettingGroup.jsonSchema`, `JsonSchema.rule` and `config`
  throw an `Error` for a declaration that cannot work. A test that imports the module catches it.
- A running `version` that is not a version stops the program with a defect.
- Each refusal ends the span of its call: `config.layer`, `config.set`, `config.remove`, `config.edit` or the command's
  own.
