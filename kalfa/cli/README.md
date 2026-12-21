# @kalfa/cli

The `kalfa` command, and the shape a package exports so `kalfa` can run it. This package is the one place that knows
what a subcommand is. A package that gives one imports `@kalfa/cli/Subcommand` and nothing else of this package.

A **subcommand** is one package's command under `kalfa`, such as `kalfa records search`. Its first word is its **root
name**, such as `records`. Each package that has one exports a `subcommand` from its `./cli` entry.

## Install

```sh
pnpm add --save-dev @kalfa/cli effect @effect/platform-node
```

`effect` and `@effect/platform-node` are peers, from `^4.2.0`. `pnpm exec kalfa --help` lists every subcommand the
nearest `package.json`'s dependencies give.

## Entry points

- `@kalfa/cli/Subcommand`: `Subcommand.make` and the types around it. What a package that gives a subcommand imports.
- `@kalfa/cli/bin` exports `run()` for a Node executable that embeds the command. Call it once from the main module. It reads the process arguments and exits with the command’s status.
- The `kalfa` bin: the command a person or an agent runs.

## Learn more

- [Tutorials](./docs/tutorials/index.md): run your first subcommand.
- [How-to guides](./docs/how-to/index.md): export a subcommand, report through Diagnostics, pin a repo's copy.
- [Reference](./docs/reference/index.md): `Subcommand`, the command's flags, exit codes and the `kalfa` field.
- [Explanation](./docs/explanation/index.md): the thin host, and which copy runs.

## What to import

A package that reports imports `@kalfa/diagnostics`: it declares codes with `Diagnostic.make` and reports through
`Diagnostics.report`. Diagnostics' page on npm says [how to write a message and a hint](https://www.npmjs.com/package/@kalfa/diagnostics), so
an agent can act on them.

A package that only gives a subcommand imports `@kalfa/cli` only for `Subcommand`.

## The store

A **store** is where one run's finished spans go. A direct dependency names the entry that builds it in its `kalfa.spans`
field, such as `"kalfa": { "spans": "./spans" }`, and that entry of its `exports` exports `layer`: a Layer that gives
Effect's tracer. With no store named, the spans go nowhere.

```ts
import { Layer, Tracer } from "effect";

// A store's entry, the ./spans of "kalfa": { "spans": "./spans" }: it exports `layer`, a Layer that gives a tracer.
export const layer = Layer.succeed(
  Tracer.Tracer,
  Tracer.make({ span: (options) => new Tracer.NativeSpan(options) }),
);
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
