# CLI

The `kalfa` command, and the contract every package's subcommand under it keeps: how it is found, how it is named,
what it reports and what its exit code means. What a diagnostic is (its code, severity, message, place and hint) is
Diagnostics' ([`kalfa/diagnostics/GLOSSARY.md`](../diagnostics/GLOSSARY.md)).

## Language

**Command**:
The whole `kalfa` entry: one root that holds the subcommand of every kalfa package a repo depends on directly.
_Avoid_: tool, binary, app, program

**Root**:
The repo's top folder: the nearest folder at or above the run folder that holds a `.git`, else the nearest folder with a
`package.json`. A subcommand's relative paths start here.
_Avoid_: workspace root, project root, cwd

**Run folder**:
The folder `kalfa` was called in. A subcommand is told it as `Folders.here`, and the run's span carries it counted from the
root.
_Avoid_: cwd, working folder, current folder

**Nearest package**:
The repo's own package that the run belongs to: the nearest `package.json` at or above the run folder, never above the root. Its direct dependencies give the subcommands. A bare "package" elsewhere in this file is an installed one.
_Avoid_: project, manifest folder

**Nearest copy**:
The copy of `@kalfa/cli` that the nearest package resolves. A `kalfa` that is not that copy hands the run to it, and a
run is never handed to the copy that is running.
_Avoid_: local install, repo version, shim

**Released copy**:
A `@kalfa/cli`, or a plugin, installed from npm at a version the catalog pins, as the repo's root installs it. It runs what
was released, not the branch's code.
_Avoid_: global, stage0, last known good, published copy

**Workspace copy**:
A package linked from the repo's own folders by `workspace:`, so it runs the branch's code, as an app in the repo may link cli and
records. Each folder runs the copy its own package names.
_Avoid_: local copy, dev copy, linked copy

**Subcommand**:
One package's command under `kalfa`, found through the `kalfa.cli` field in that package's manifest.
_Avoid_: plugin, extension, tool

**Root name**:
A subcommand's first word, such as `records`. Two installed packages with the same root name stop the command from
starting, and so does a package that takes the name of a built-in, `config` or `explain`.
_Avoid_: alias, command name

**Store**:
Where the command's finished spans go for one run. A direct dependency names the entry point that builds it in its
`kalfa.spans` field; with none, the spans go nowhere. Telemetry's word, as
[`kalfa/telemetry/GLOSSARY.md`](../telemetry/GLOSSARY.md) defines it.
_Avoid_: span store, exporter, sink, backend

**Failure**:
A subcommand that could not finish, told apart from one that reported errors. It has a message and no code, place or
severity. A subcommand that stops with an error that carries its own diagnostic is not a failure: the command reports
that diagnostic.
_Avoid_: crash, error, abort

**Warning line**:
The one line `kalfa: warning: <message>` on standard error when a run goes on though something it was given is broken, such
as a store that does not load. It has no code, place or severity, is not a diagnostic and does not change the exit code.
_Avoid_: warning (alone: in Diagnostics it is a severity), warn

**Exit code**:
What a subcommand ends with: 0 when it reported no error, 1 when it reported one or more errors (already
printed), 2 when it could not finish.
_Avoid_: status, return code

**Readable line**:
How the command prints one diagnostic by default: one line on standard error with its place, severity, code, message and
hint, with no line break in it.
_Avoid_: pretty output, human format, log line

**Write command**:
A subcommand that changes something. It sends one message to a process the app runs, and the app decides and
writes. A subcommand that only reads stays on the device.
_Avoid_: mutation, action, remote command

**Direct**:
How a write command writes when the app is down: it writes the entry itself, straight into the app's Ledger. The
program's guard does not run, and the entry's sender says it was direct. Only a write command that needs nothing but
the Ledger has it.
_Avoid_: offline, force, bypass, local mode
