# Diagnostic

Import: `import * as Diagnostic from "@kalfa/diagnostics/Diagnostic"`.

What a diagnostic is: its code, severity, place and fields, the declaration of a code, and a carried diagnostic. The
module runs no program, prints nothing and picks no exit code.

## Code

Schema and type. A diagnostic's code: a root name, one slash and a name, such as `config/unknown-setting`.

- Each part is lowercase words of letters and digits, joined by single hyphens.
- The root starts with a letter. The name may start with a digit.
- The type is a branded string (`@kalfa/diagnostics/Code`).

## Severity

Schema and type. `"error"` or `"warning"`. An error fails the subcommand; a warning is only advice.

## Place

Schema and type. Where a diagnostic points: one of four kinds, told apart by `_tag`.

| `_tag`        | Fields                                | Text form from `formatPlace`         |
| ------------- | ------------------------------------- | ------------------------------------ |
| `repo`        | `path`, optional `line` and `column`  | `path`, `path:line`, `path:line:col` |
| `home`        | `path`, optional `line` and `column`  | `path`, `path:line`, `path:line:col` |
| `environment` | `name`                                | `environment variable NAME`          |
| `flag`        | `name`                                | `flag --name`                        |

```ts
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";

// A file in the repo: a path from the repo root, with a line and a column when known. The whole repo is ".".
const repo: Diagnostic.Place = { _tag: "repo", path: "docs/setup.md", line: 12 };

// A file under the home folder: starts with "~/" or "$NAME/". A login name is never printed.
const home: Diagnostic.Place = { _tag: "home", path: "~/.demo/demo.toml", line: 3, column: 1 };
const variableHome: Diagnostic.Place = { _tag: "home", path: "$DEMO_HOME/demo.toml", line: 2 };

// An environment variable, by name. No line and no column.
const environment: Diagnostic.Place = { _tag: "environment", name: "DEMO_INSTANCE_PORT" };

// A command-line flag, by name as typed, with its hyphens. No line and no column.
const flag: Diagnostic.Place = { _tag: "flag", name: "--instance.port" };

Diagnostic.formatPlace(repo); // "docs/setup.md:12"
Diagnostic.formatPlace(home); // "~/.demo/demo.toml:3:1"
Diagnostic.formatPlace(variableHome); // "$DEMO_HOME/demo.toml:2"
Diagnostic.formatPlace(environment); // "environment variable DEMO_INSTANCE_PORT"
Diagnostic.formatPlace(flag); // "flag --instance.port"
```

### Rules

- **Lines and columns** are whole numbers from 1. A column needs a line. The whole repo, `.`, takes no line.
- **A repo path** is a path from the repo root, or `.` for the whole repo. It has no leading `/`, no `./` start, no
  `.` or `..` part, no empty part, no trailing `/` and no backslash. Its first part does not start with `~` or `$` and
  holds no `:`, so it is never `~login`, `$HOME`, a drive such as `C:` or a scheme such as `file:`. A `:` deeper in
  the path is allowed.
- **A home path** is `~/` or `$NAME/`, then one or more parts that follow the same part rules. `~` alone,
  `~login/...`, `${NAME}/...` and an absolute path are refused. `$NAME` is a name a shell can expand: a letter or
  `_`, then letters, digits and `_`.
- **An environment variable's name** is a name a shell can expand, as above.
- **A flag's name** is written as typed: `-` and exactly one character, or `--` and a name that does not start with
  `-`. It holds no `=`, no whitespace, no control character, no format character (such as a zero-width space) and no
  lone surrogate.
- **An environment variable and a flag** take no line and no column. A line on one is refused, not dropped, and does
  not compile.
- **A refusal** says which rule failed. It never repeats the path or the name.
- The module reads no home folder and no environment. A reader's own shell expands `~` and `$NAME`.

### Members

`Place` is a tagged union schema, so it has Effect's tagged-union helpers:

- `Place.cases.<kind>.make(fields)` builds a place of that kind without a hand-written `_tag`. It checks the place and
  throws on a bad one.
- `Place.match(place, { repo, home, environment, flag })` runs the function for the place's kind.
- `Place.guards.<kind>` and `Place.isAnyOf([...kinds])` test a value's kind.

## formatPlace

```text
formatPlace(place: Place): string
```

A place's text form, for a person to read: see the table under [Place](#place). The path or name is written as given;
nothing is escaped. It reads nothing, prints nothing and runs no Effect.

## Reported

Schema and type. One reported diagnostic: all five fields are required.

| Field      | Type       | Rule                                       |
| ---------- | ---------- | ------------------------------------------ |
| `code`     | `Code`     | A code, as [Code](#code) says.             |
| `severity` | `Severity` | `"error"` or `"warning"`.                  |
| `message`  | `string`   | Not empty and not only whitespace.         |
| `place`    | `Place`    | A place, as [Place](#place) says.          |
| `hint`     | `string`   | Not empty and not only whitespace.         |

## Declared

Interface. A declared code, made only by [`make`](#make).

| Field     | Type     | Meaning                                    |
| --------- | -------- | ------------------------------------------ |
| `code`    | `Code`   | The code.                                  |
| `explain` | `string` | The long text, in Markdown, kept as given. |

An object with a `code` and an `explain` is not a `Declared`: the type holds a symbol key that only `make` sets.

## make

```text
make(code: string, options: { readonly explain: string }): Declared
```

Declares a code with its long text.

- Throws an `Error` when the code is not a [Code](#code). The message names the code and the expected shape.
- Throws an `Error` when the long text is empty or only whitespace.
- Keeps the long text exactly as given.

```ts
export const UnknownSetting = Diagnostic.make("config/unknown-setting", {
  explain: "A settings file names a setting that no app declares. Check the spelling against the settings reference.",
});
```

## Carried

Interface. A carried diagnostic, made only by [`carry`](#carry), that a typed error holds under the key `diagnostic`.

| Field      | Type                                                    | Meaning                                    |
| ---------- | ------------------------------------------------------- | ------------------------------------------ |
| `declared` | `Declared`                                              | The declared code.                         |
| `fields`   | `{ message, place, hint }` and `severity: "error"`      | The fields as given, unchecked.            |

`fields` fits [`Diagnostics.Fields`](./Diagnostics.md#fields), so it passes straight to `report`.

## carry

```text
carry(declared: Declared, fields: { message: string; place: Place; hint: string }): Carried
```

Makes a carried diagnostic.

- Takes no severity. The severity is always `"error"`.
- Checks nothing. A blank message or a bad place is caught when the diagnostic is reported.
- Copies only `message`, `place` and `hint`. Any other key in `fields`, a severity among them, is dropped.

## fromError

```text
fromError(cause: unknown): Option<Carried>
```

Reads the carried diagnostic from any value.

- Gives `Option.some` of the value's `diagnostic`, whether the value holds the key or its class has a getter for it.
- Gives `Option.none()` when the value has no `diagnostic`, or when it is not one `carry` made.
- Does not catch a getter that throws. Does not follow a `cause`.
