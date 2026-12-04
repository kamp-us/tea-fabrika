# About setting groups

An app's settings are easy to scatter. One module reads an environment variable, another reads a file, a third has a
default buried in a function call. Nobody can say which settings exist, what each one means, or where the value a
process is running with came from. This package answers all three from one place: the declaration.

## One declaration, many readers

A setting is declared once: a name, a schema, a default and a sentence a person reads. Everything else is made from
that declaration:

- the type a program reads, so a wrong type does not compile;
- the check a value must pass, from the schema;
- its TOML key, its environment variable and its command-line flag, from the name;
- the editor's JSON Schema of each configuration file;
- the Markdown reference page.

Since all of these come from one declaration, they cannot disagree. A setting documented in the reference is the one the
start checks, and an editor marks exactly the values the start would refuse. That last part is why
`SettingGroup.jsonSchema` throws for a check it cannot write exactly, rather than write a looser schema: a schema that
lets through what the start refuses is worse than none.

## Read only through the group

A program never reads a setting on its own. It reads the group, and the group needs its layer. A program that forgot the
layer does not compile. So no code can read one variable from the environment and skip the files, or read the files but
skip the check.

The layer does its work in a fixed order. It reads the repo configuration and checks the repo's minimum version first,
so an app too old for the repo stops before it reads anything else. Then it checks both files whole, and only then
resolves each value. A file with one bad value stops the start, even when a flag would have set that value. The point is
that a file a person wrote is either right or reported, never half used.

## A value knows where it came from

Each value keeps its origin: the default, a flag by name, a variable by name, or a file and line. When a process runs
with a surprising value, the answer to "where did that come from?" is data, not a guess. The `config list` command
prints it beside every value.

The same care runs through every refusal. A message names the file, the line and the setting, in words a person can act
on. It never holds the value, since a value may be a secret, and never an absolute path, since a path may hold a login
name. A program reads the same facts as data, from the error's `place` and `diagnostic`, and never parses the message.

## One file, many packages

Every package of an app keeps its settings in the one `.<app>/<app>.toml`. A package's group cannot tell another
package's key from a typo, so its start reads only its own keys and leaves every other key out. Every fault on its own
keys still stops it.

That leaves typos to someone who knows every key. The `config` command takes every group of the app, joins them, and
keeps the strict check: a key no group names is refused, with the nearest name. That is why the command is run after a
hand edit, and why an app mounts it with all its groups.

## Restart settings and live settings

Most settings are restart settings: a process reads them when it starts, and a change applies at the next start. This
keeps a running process simple: its values never move under it.

A live setting is for the few values worth changing while a process runs. The group gives it as a `Live`, a different
type from a plain value, so code cannot mistake one for the other. The layer watches the files, waits for a quiet moment,
checks the whole file again, and publishes each new value. A refused change is logged, and the last good values hold.

## Processes that cannot read files

A Worker has no file system. Rather than give it a second way to read settings, the process that can read the files
gives it snapshots: every value, its origin and a hash, as plain JSON. The Worker starts the same group from them. It
gets the same values, the same origins and the same live updates, and the files are still read and checked in one place
only.

## What this page does not cover

- How to write each part of a declaration: see [How to declare an app's settings](../how-to/declare-settings.md).
- Why a value is plain data: see [Why a setting's value is plain data](plain-data.md).
- The exact names and order: see [Names, files and precedence](../reference/names-and-files.md).
