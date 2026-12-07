# @kalfa/cli

The `kalfa` command, and the shape a package exports so `kalfa` can run it. This package is the one place that knows
what a subcommand is. A package that gives one imports `@kalfa/cli/Subcommand` and nothing else of this package.

A **subcommand** is one package's command under `kalfa`, such as `kalfa records check`. Its first word is its **root
name**, such as `records`. Each package that has one exports a `subcommand` from its `./cli` entry.

This page covers what a package exports, then how `kalfa` finds and runs it and what it prints.

## Export a subcommand

Write the command as an `effect/cli` command named by the root name, declare each code the package reports, and give
both to `Subcommand.make` with the Layer the command needs.

```ts
import * as Subcommand from "@kalfa/cli/Subcommand";
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import * as Diagnostics from "@kalfa/diagnostics/Diagnostics";
import { Console, Effect, Layer } from "effect";
import { Command } from "effect/cli";

export const KeyShape = Diagnostic.make("leak/key-shape", { explain: "A line has the shape of a private key." });

const check = Command.make("check", {}, () =>
  Effect.gen(function* () {
    yield* Console.log("checked 2 files");
    yield* Diagnostics.report(KeyShape, {
      severity: "error",
      message: "Line 4 of `notes.md` has the shape of a private key.",
      place: { _tag: "repo", path: "notes.md", line: 4 },
      hint: "Remove the line and rotate the key.",
    });
  }),
);

// Subcommand<"leak">
export const subcommand = Subcommand.make(Command.make("leak").pipe(Command.withSubcommands([check])), {
  layer: Layer.empty,
  diagnostics: [KeyShape],
});
```

- `make` throws when the name is not a root name: lowercase words joined by single hyphens, starting with a letter. The
  rule is the one for the root of a diagnostic's code, so the two cannot drift.
- The Layer is given to the command inside `make`, so a subcommand cannot run without it. A command that needs a
  service that the Layer, `Diagnostics` and Node's platform do not give is a compile error, and the error names it.
- `kalfa` gives a subcommand Node's platform (`Subcommand.Platform`: file system, path, standard streams, terminal and
  child processes) and the `Diagnostics` service, and nothing else. Anything more goes in the Layer.
- `diagnostics` lists every code the package declared, so a command can print each code's long text on request.
- `Subcommand.isSubcommand` says whether a value is one that `make` built, even from another copy of this package.

## What to import

A package that reports imports `@kalfa/diagnostics`: it declares codes with `Diagnostic.make` and reports through
`Diagnostics.report`. Diagnostics' README says [how to write a message and a hint](../diagnostics/README.md), so an
agent can act on them.

A package that only gives a subcommand imports `@kalfa/cli` only for `Subcommand`. Nothing else in this package is
public.

## Run kalfa

`kalfa <root name> ...` runs one package's subcommand, from any folder of a repo.

**Where it runs.** The repo's **root** is the nearest folder at or above the run folder that holds a `.git`. With no
`.git` anywhere above, it is the nearest folder with a `package.json`. The **nearest package** is the nearest `package.json`
at or above the run folder, never above the root, and `kalfa` reads that one for the dependencies below. With no
`package.json` from the run folder up to the root, the run stops and says so. `kalfa` moves into the root before it
runs a subcommand, so a relative `Path.resolve` starts there, and hands each subcommand a `Folders` service with the
root and the run folder (`Subcommand.Folders`). The run's span `cli.run` carries `kalfa.cli.here`, the run folder
counted from the root, and `.` at the root.

**Which copy runs.** A global `kalfa` hands the run to the nearest installed `@kalfa/cli`, the one that package
resolves, so a repo runs the version it pins. That copy runs as `node <its bin>` in the root, with the same arguments,
streams and exit code. A first argument `--skip-infer`, or `KALFA_SKIP_INFER` set, runs the copy that was started
and never hands off. The hand-off sets both for the copy it starts, so it never hands off twice. A repo with no
installed copy, or one that is the copy running, runs here. The running copy is told from the installed one by real
path, so a workspace link and the folder it points to are one copy. An installed copy that names no `kalfa` bin prints
one `kalfa: warning:` line, and this copy runs. A bin file that is not there, or a copy Node cannot start, prints one
`kalfa:` line and ends 2. The other copy shares the run's process group, so a signal sent to the group reaches it too.
A copy that crashes may end 1, as one that reported errors does, and that code is passed on as it is: any other code
it ends with is 2.

**How it finds a subcommand.** Each direct dependency of the package's `package.json` (`dependencies`, `devDependencies` and
`optionalDependencies`, each name once) whose own `package.json` has a `kalfa.cli` field gives one. The field is `"."` or
a `"./"` path inside the package, such as `"kalfa": { "cli": "./cli" }`, and that entry of the package's `exports` must
export `subcommand`. Nothing runs to find them: not a dependency's own dependencies, not `PATH`, no package's code.
A listed dependency that is not installed stops the start, unless it is optional. So does an entry that exports no
`subcommand`, and one whose `exports` give the path no `"default"` condition. Each stop names the package.

**How it runs one.** Every found subcommand is loaded on each run, all at once, so help lists them all. The one asked
for runs on Node's platform with its own Layer, and with the `Diagnostics` service that prints each report as it is made.

**What it prints.** Standard output holds only what a handler prints through `Console`, as it is, and the help or the
version a person asked for. Everything `kalfa` writes itself goes to standard error:

```text
docs/setup.md:12: error leak/key-shape: A line has the shape of a private key. Hint: Remove the key and rotate it.
```

That is the **readable line**: `<place>: <severity> <code>: <message> Hint: <hint>`, one for each report. A control,
format or surrogate character, U+2028, U+2029 and a backslash are written as JSON writes them (`\n`, `\u001b`, `\\`),
so a report is always one line and the escape can be undone. A run that could not finish ends with one more line,
`kalfa: <message>`, with no code, place or severity. The help of a bad invocation comes before it.

**Exit codes.** 0 when the handler finished and reported no error (warnings alone are 0, and so are `--help` and
`--version`). 1 when it finished and reported one or more errors, each already printed. 2 when it could not finish: a
refused start, a bad invocation, a failure or a defect in the handler, or Ctrl-C. Standard output and error are written
out before the process exits, so a pipe that reads them gets every byte even at exit code 1 or 2.

## The store

A **store** is where one run's finished spans go. A direct dependency names the entry that builds it in its `kalfa.spans`
field, such as `"kalfa": { "spans": "./spans" }`, and that entry of its `exports` exports `layer`: a Layer that gives
Effect's tracer. With no store named, the spans go nowhere.

```ts
import { Layer, Tracer } from "effect";

// A store's entry, the ./spans of "kalfa": { "spans": "./spans" }: it exports `layer`, a Layer that gives a tracer.
export const layer = Layer.succeed(Tracer.Tracer, Tracer.make({ span: (options) => new Tracer.NativeSpan(options) }));
```

- `kalfa` reads every manifest first, so it knows the store before anything runs. It loads the entry, builds the Layer,
  and runs the whole command under the tracer it gives: `cli.run` and every step inside it. The Layer's closing step
  runs once the run has ended, before `kalfa` answers. A run stopped with Ctrl-C answers at once, before the closing step
  has finished, so the spans that step had not yet sent are dropped.
- `kalfa` takes the tracer from the Layer and nothing else. A `Console` or a `Path` the Layer also gives never reaches a
  subcommand: a store is a place for spans only.
- A package may have both `kalfa.cli` and `kalfa.spans`. More than one package with `kalfa.spans` stops the start, naming each,
  and so does a store entry whose `exports` give the path no `"default"` condition.
- A store that is broken changes neither what the run prints nor its exit code. One that does not load (its module
  throws, it has no `layer` of its own, or its `layer` is not a Layer) prints one line, `kalfa: warning: <message>`, ending in a short fixed reason such as
  `(its module threw)`, and its spans are dropped. One whose Layer fails to build or to close, or whose tracer throws, is dropped without a word, since the store is the
  only place to say so. A throw from the tracer or one of its spans drops only that span or that call. This does not cover a
  tracer's `context` hook: `kalfa` passes it on unguarded.
- `kalfa` does not time the closing step. A store that sends spans to a place that may be out of reach bounds its own
  wait, as Effect's OTLP tracer does with its `shutdownTimeout` option. Ctrl-C stops a run that waits on a
  closing step, without waiting for it.

## One file

No. `pnpm build` (tsdown) writes `dist/` as one module for each source file that `Subcommand.ts` and `bin.ts` reach, with a type file and a map for each, so `dist/bin.js` is the command's entry and not the whole command. It imports `effect` and `@effect/platform-node`, which this package lists as peers, so it runs only where a package manager has installed them: `node dist/bin.js --skip-infer --version` prints the version in this repo. A subcommand is found the same way, from the repo's `node_modules`, so `kalfa ci paths` has no `@kalfa/ci` to run until a package manager has installed it.
