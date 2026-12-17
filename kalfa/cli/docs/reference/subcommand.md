# Subcommand

`import * as Subcommand from "@kalfa/cli/Subcommand"`. The one entry of the package besides `package.json`.

## `Subcommand.make(command, options)`

Builds a `Subcommand<Name>` from an `effect/cli` command and its options.

| Option        | Type                 | Meaning                                                                                                                                  |
| ------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `layer`       | `Layer`              | Everything the command needs beyond `Platform` and `Diagnostics`. `make` gives it to the command, so a subcommand cannot run without it. |
| `diagnostics` | list of `Diagnostic` | Every code the package declared, so a command can print each code's long text on request.                                                |

`make` throws when the command's name is not a root name: lowercase words joined by single hyphens, starting with a
letter. It is the rule for the root of a diagnostic's code, so the two cannot drift.

## `Subcommand.isSubcommand(value)`

Says whether a value is one that `make` built, even from another copy of this package.

## `Subcommand.Platform`

What `kalfa` gives a subcommand: Node's file system, path, standard streams, terminal and child processes. The
`Diagnostics` service comes with it. Nothing else is given.

## `Subcommand.Folders`

A service holding two paths: the repo's `root`, and `here`, the folder `kalfa` ran in. `kalfa` moves into the root before
it runs a subcommand, so a relative `Path.resolve` starts there.

## The `kalfa` field of `package.json`

| Field         | Value                                     | Meaning                                                                                                         |
| ------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `kalfa.cli`   | `"."` or a `"./"` path inside the package | The entry of the package's `exports` that exports `subcommand`.                                                 |
| `kalfa.spans` | the same shape                            | The entry that exports `layer`, a Layer that gives Effect's tracer. See [the store](../../README.md#the-store). |

## Peers

`effect` and `@effect/platform-node`, from `^4.2.0`.
