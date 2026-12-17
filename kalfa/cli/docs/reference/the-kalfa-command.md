# The kalfa command

`kalfa <root name> ...` runs one package's subcommand, from any folder of a repo.

## Where it runs

- The repo's **root** is the nearest folder at or above the run folder that holds a `.git`. With no `.git` anywhere
  above, it is the nearest folder with a `package.json`.
- The **nearest package** is the nearest `package.json` at or above the run folder, never above the root. `kalfa` reads
  that one for the dependencies below. With no `package.json` from the run folder up to the root, the run stops and says
  so.
- `kalfa` moves into the root before it runs a subcommand, and hands the subcommand a `Folders` service with the root and
  the run folder.
- The run's span `cli.run` carries `kalfa.cli.here`, the run folder counted from the root, and `.` at the root.

## How it finds a subcommand

Each direct dependency of the nearest package (`dependencies`, `devDependencies` and `optionalDependencies`, each name
once) whose own `package.json` has a `kalfa.cli` field gives one. Nothing runs to find them: not a dependency's own
dependencies, not `PATH`, no package's code.

The run stops, naming the package, when:

- a listed dependency is not installed, unless it is optional;
- the entry exports no `subcommand`;
- the entry's `exports` give the path no `"default"` condition.

Every found subcommand is loaded on each run, all at once, so help lists them all. The one asked for runs on Node's
platform with its own Layer, and with the `Diagnostics` service.

## Which copy runs

See [Which copy runs](../explanation/which-copy-runs.md) for why. The rules:

- A global `kalfa` hands the run to the nearest installed `@kalfa/cli`: the one the nearest package resolves. That copy
  runs as `node <its bin>` in the root, with the same arguments, streams and exit code.
- A first argument `--skip-infer`, or `KALFA_SKIP_INFER` set, runs the copy that was started and never hands off. The
  hand-off sets both for the copy it starts, so it never hands off twice.
- A repo with no installed copy, or one that is the copy running, runs here. The two are told apart by real path, so a
  workspace link and the folder it points to are one copy.
- An installed copy that names no `kalfa` bin prints one `kalfa: warning:` line, and this copy runs.
- A bin file that is not there, or a copy Node cannot start, prints one `kalfa:` line and ends 2.
- The other copy shares the run's process group, so a signal sent to the group reaches it too. A copy that crashes may
  end 1, as one that reported errors does, and that code is passed on as it is. Any other code it ends with is 2.

## What it prints

Standard output holds only what a handler prints through `Console`, as it is, and the help or the version a person asked
for. Everything `kalfa` writes itself goes to standard error.

The **readable line**, one for each report:

```text
<place>: <severity> <code>: <message> Hint: <hint>
```

A control, format or surrogate character, U+2028, U+2029 and a backslash are written as JSON writes them (`\n`,
`\u001b`, `\\`), so a report is always one line and the escape can be undone. A run that could not finish ends with one more
line, `kalfa: <message>`, with no code, place or severity. The help of a bad invocation comes before it.

## Exit codes

| Code | Meaning                                                                                                       |
| ---- | ------------------------------------------------------------------------------------------------------------- |
| 0    | The handler finished and reported no error. Warnings alone are 0, and so are `--help` and `--version`.        |
| 1    | The handler finished and reported one or more errors, each already printed.                                   |
| 2    | The run could not finish: a refused start, a bad invocation, a failure or a defect in the handler, or Ctrl-C. |

Standard output and error are written out before the process exits, so a pipe that reads them gets every byte at exit
code 1 or 2.
