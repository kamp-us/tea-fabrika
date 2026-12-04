# Names, files and precedence

What the app's name and a setting's name decide. The examples use the app `demo` and the setting
`delivery.carry-rule`.

## The app's name

One lowercase word, a letter first, then letters and digits: `demo`. A group accepts settings of one app only.

| The name picks | For `demo` |
|---|---|
| The repo configuration | `<repo>/.demo/demo.toml` |
| The user configuration | `$DEMO_HOME/demo.toml` when `DEMO_HOME` is set, else `$HOME/.demo/demo.toml`, else none |
| The environment prefix | `DEMO_` |
| The home variable | `DEMO_HOME` |
| The minimum-version key | `demo-version`, in the repo configuration only |

Messages name a file as a person reads it: `.demo/demo.toml`, `~/.demo/demo.toml` or `$DEMO_HOME/demo.toml`, never by
an absolute path.

## A setting's name

Dotted words. Each word is lowercase letters and digits, with single hyphens between.

| The name picks | For `delivery.carry-rule` |
|---|---|
| The field a program reads | `carryRule`: the last word, hyphens joined |
| The TOML key | `carry-rule` in the `[delivery]` table |
| The environment variable | `DEMO_DELIVERY_CARRY_RULE`: the app's name and every word, in capitals, joined by `_` |
| The flag | `--delivery.carry-rule` |

A file-only setting has no flag, and a variable that names it stops the start.

## Precedence

The first source that holds a value wins:

1. a command-line flag;
2. an environment variable;
3. the repo configuration;
4. the user configuration;
5. the default.

A required setting that no source sets stops the start with reason `missing`. The file scope limits which of the two
files may set a value. A flag and a variable may set any setting that is not file-only.

## The files

- A missing file counts as empty.
- Each file is checked whole before any value is resolved, so a bad value stops the start even when a higher source
  sets that setting.
- A start reads only its own group's keys: the keys on the way to one of the group's settings, or inside one. Every
  other key is left out before the strict check, since another package of the app may own it. A key left out, typo or
  not, is in no message, no log and no span of the start. The `config` command, which joins every group, reports it.
- Every fault on an own key still stops the start: a value its schema refuses, a setting in a file its scope leaves out,
  `<app>-version` in the user configuration, a plain value where its table belongs, or a member its value does not
  name.
- An edit leaves every key it does not own as it was, byte for byte.
- The repo configuration's `<app>-version` is the oldest app version it accepts. A running app older than it stops with
  reason `version`, before the user configuration is read. In the user configuration, `<app>-version` stops the start.
- A setting with a dotted name is a table in TOML. A record value can be written inline, under its own header, or by
  dotted keys.

```toml
demo-version = "1.2.0"

[delivery]
carry-rule = "squash"
```
