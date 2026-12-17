Approved by the lead agent, builds ticket 2076 slice 3, the span store; body 4b2a49dacd5d
Plancheck-Version: 3

# Plan: the kalfa command's span store (ticket 2076, slice 3 of 3)

This is the kalfa packages, the package `kalfa/cli` (`@kalfa/cli`). It is neither today's frozen version nor `next/`.
The ticket is https://github.com/kamp-us/tea-fabrika/issues/2076. Its one blocker,
https://github.com/kamp-us/tea-fabrika/issues/1917 (Diagnostics: declare a code and report through it), is closed, so
nothing here is blocked. Slices 1 and 2 landed as https://github.com/kamp-us/tea-fabrika/pull/2289 (the shape a package
exports) and https://github.com/kamp-us/tea-fabrika/pull/2311 (the command), from the plan
`.kalfa/quests/kalfa-cli-command-PLAN.md`. This plan is the last slice: the store. It closes the ticket's seven store
criteria, the ones about `kalfa.spans`, and only those. Words: `kalfa/cli/GLOSSARY.md`, `kalfa/diagnostics/GLOSSARY.md`
and `kalfa/telemetry/GLOSSARY.md` (for **Store**).

A direct dependency whose `package.json` has a `kalfa.spans` field names the entry point that builds the store for the
run's spans. `kalfa` reads every manifest first, with no span, picks the store, loads it and builds its Layer. Then the
whole run (`cli.run`, with `cli.find`, `cli.load`, `cli.command`, `cli.print` and `cli.exit` inside it) runs under the
tracer that Layer gives, and the Layer's closing step runs once the run has ended. A store that is broken in any way
changes neither what the run prints nor its exit code, except that a store that does not load prints one warning line.
About 120 product lines.

```ts
// The whole idea, a sketch. Nothing here was type-checked.
// A store package's manifest: "kalfa": { "spans": "./spans" }, and "exports": { "./spans": "./spans.js" }.
// Its ./spans entry exports `layer`, a Layer that gives Effect's tracer. Here, Effect's own OTLP one:
export const layer = OtlpTracer.layer({ url, shutdownTimeout: "2 seconds" }).pipe(
  Layer.provide(deps),
);

// kalfa/cli/src/internal/run.ts, slice 3:
export const main = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const listed = yield* Effect.exit(list); // every manifest, read once, no span yet
    const store = yield* Effect.exit(Store.pick(listed)); // none, one, or `two-stores`
    const layer = yield* Store.load(store); // a warning and none when it does not load
    return yield* Store.around(layer, run(args, listed, store)); // cli.run under the store's tracer, then close
  }).pipe(Effect.onInterrupt(() => Console.error(Print.failure(STOPPED))));

// $ kalfa leak check        (with @demo/spans installed)
// stdout: checked 2 files
// stderr: docs/setup.md:12: error leak/key-shape: A line has the shape of a private key. Hint: Remove the key and rotate it.
// exit code 1; the store got cli.run, cli.find, cli.load, cli.command, cli.print and cli.exit, all ended, then closed
```

## Calls under 80%, read these first

Each picks how the code does what the ticket and decision 1882 already say. The plan takes each lean and goes on.

- **A store that does not load prints `kalfa: warning: <message>` (75%).** The ticket asks for "a warning on standard
  error" and gives no shape. The owner's answer on the ticket fixed `kalfa: <message>` for a failure, and a warning is
  not a failure, so it takes the word `warning` after the program's name, as `gcc: warning:` does. The message is
  `The store in <pkg> did not load, so this run's spans are dropped.`, escaped as every line `kalfa` writes. It is not a
  diagnostic: a diagnostic needs a place, and a store has none of the four kinds Diagnostics knows. A person reads this
  line, so the lead may hold it for the owner. Separable: only `warning` in `kalfa/cli/src/internal/print.ts` and the
  pinned text in K27 change.
- **A tracer whose own span calls throw is not guarded (75%).** The ticket's failing tracer is one that "cannot reach
  its store": decision 1882 names a missing client key and an app out of reach. Those fail when the Layer builds, or in
  the store's background sender and its closing step, and K27 covers each. A tracer whose `span()` or `end()` throws in
  the middle of a run would end the run 2. Wrapping every span call costs an indirection on every span of every run, for
  a fault of a store package we write ourselves. What settles it: the lead's read. Separable: one function in
  `kalfa/cli/src/internal/store.ts`, and one more class in K27.
- **The manifest reads leave the `cli.find` span (75%).** The store is named in a manifest, so every manifest is read
  before the tracer is known. `cli.find` keeps its place and its job of picking the candidates, and a refusal of the
  read still fails inside it, so K7 and K2 keep holding. The cost: the time spent reading manifests is in no span. The
  other way, a tracer that holds spans until the store is known and then hands them on, is about 40 more lines and a
  second tracer in every run.

## How others do it

Read, unless marked "from memory".

- **Elm and Erlang/OTP.** Erlang's `logger` takes handlers from `sys.config` and starts them before the application's
  own processes, and an OTP application that fails to start one handler still starts (from memory). Elm has no tracing.
  Taken: the store is set up before anything it would record, and a broken one does not stop the run.
- **OpenTelemetry's tracer provider (from memory, not fetched).** A batch span processor sends spans in the background
  and once more at `forceFlush` or `shutdown`, which the process calls before it exits. The SDK's rule is that an
  exporter's failure never fails the program. Taken: the store's Layer wraps the whole run, its closing step is that
  flush, and its failures are dropped.
- **Effect 4.1.3's own OTLP tracer, read in `node_modules/effect/src/observability/OtlpTracer.ts` and
  `OtlpExporter.ts`.** `OtlpTracer.layer(options)` is `Layer.effect(Tracer.Tracer)` over an exporter, and its output is
  `Exporter.Flusher` as well as the tracer. The exporter flushes once more when its scope closes, bounded by its own
  `shutdownTimeout` option. Taken: a store's `layer` may give more than the tracer, so `kalfa` takes only the tracer
  from it; and how long the closing step may wait is the store's own option, as Effect's is.
- **Effect 4.1.3's tracer and layers, read in `node_modules/effect/src/Tracer.ts`, `Layer.ts`, `Scope.ts` and
  `Context.ts`.** `Tracer.Tracer` is a `Context.Reference` under the string key `"effect/Tracer"`, so a tracer from a
  second copy of Effect is still found. `Layer.isLayer` checks the string key `"~effect/Layer"`, so a store built on
  another copy is still seen as a Layer. `Scope.make`, `Layer.buildWithScope`, `Scope.close` and `Context.getOption`
  exist as the shape below uses them.
- **oclif (from memory, not fetched).** oclif runs `init` hooks from plugins named in `package.json` before a command,
  and a hook that throws is logged as a warning and the command runs. Taken: a store that fails to load warns and the
  run goes on.
- **Today's code, read.** `kalfa/cli/src/internal/run.ts` makes `main` the `cli.run` span; `find.ts` reads every
  manifest inside `cli.find`; `manifest.ts` decodes the `kalfa` field with `cli` only; `failure.ts` types each refusal's
  fields by reason, with `field` always `"cli"`; `packages.ts`'s `load` resolves from the repo's root manifest with
  `createRequire` and imports with `import()`, so a store's entry goes through the same seam and the same refusals.

## The shape

### What is read, and the store picked from it

```ts
// Sketch: kalfa/cli/src/internal/manifest.ts, grown.
/** A package's `kalfa` field: each part a subpath inside the package, decoded apart so a refusal names the part. */
export const fields: (manifest: Manifest, name: string) =>
  Effect.Effect<{ readonly cli: Option.Option<string>; readonly spans: Option.Option<string> }, Refused>
```

```ts
// Sketch: kalfa/cli/src/internal/find.ts, split in two.
/** A direct dependency as its manifest says: its name, and the subpath of each `kalfa` part it has. */
export interface Listed {
  readonly name: string
  readonly cli: Option.Option<string>
  readonly spans: Option.Option<string>
}

/** Every direct dependency, read from manifests alone. No span: the tracer is not known yet. */
export const list: Effect.Effect<ReadonlyArray<Listed>, Refused, Packages>

/** `cli.find`: the ones with `kalfa.cli`, or the refusal the read ended with. */
export const find: (listed: Exit.Exit<ReadonlyArray<Listed>, Refused>) => Effect.Effect<ReadonlyArray<Found>, Refused>
```

```ts
// Sketch: kalfa/cli/src/internal/store.ts, new.
/** The one direct dependency with `kalfa.spans`. */
export interface Store { readonly name: string; readonly spans: string }

/** None, the one store, or `two-stores` naming every package that names one, sorted. */
export const pick: (listed: ReadonlyArray<Listed>) => Effect.Effect<Option.Option<Store>, Refused>

/** The store's `layer`: `not-exported` refuses the start; an import that throws, no own `layer` key, or a value that is
 *  not a Layer print the warning and give none. No span. */
export const load: (store: Store) =>
  Effect.Effect<Option.Option<Layer.Layer<unknown, unknown, Platform>>, Refused, Packages>

/** Builds the Layer in a scope of its own, runs `run` with only the tracer it gives, then closes the scope.
 *  A build that fails or dies gives no tracer and prints nothing; a closing step that fails or dies is dropped. */
export const around: <A>(layer: Option.Option<Layer.Layer<unknown, unknown, Platform>>, run: Effect.Effect<A, never, Platform>) =>
  Effect.Effect<A, never, Platform>
```

- `around` takes only `Tracer.Tracer` from the built context (`Context.getOption`) and runs `run` under
  `Effect.withTracer`. The store's other services, such as the `Exporter.Flusher` Effect's OTLP Layer gives, or a
  `Console` a store might give, never reach a handler (call, 85%: decision 1882 makes the store a place for spans only,
  and a store that swapped a subcommand's `Console` would change what it prints).
- A refused read, two stores, or a store with no `default` condition all give no tracer and become the refusal that
  `cli.find` fails with inside `cli.run`, so every refusal still prints one `kalfa: <message>` line and ends 2 from the
  one place that picks exit codes. Order: the read, then `pick`, then `load`.
- A dependency may have both `kalfa.cli` and `kalfa.spans`: it is a subcommand and the store (call, 90%: decision 1882
  puts `kalfa trace` and the span log store in one package, `@kalfa/telemetry`).
- Loading the store makes no span, since there is no tracer yet. No new span and no new attribute (call, 80%: the store
  knows itself, so a `kalfa.cli.store` attribute tells it nothing).
- The build failure and the closing step's failure are dropped with a comment saying why the failure is truly nothing to
  record: the only place a record would go is the store that failed (the pattern
  `.kalfa/patterns/effect-swallowed-failures-leave-a-trace.md`, "A bare `Effect.ignore` is a smell").
- Ctrl-C: `Effect.onInterrupt` moves from inside `cli.run` to the outside of `main`, so a run stopped while a store
  builds, while it runs, or while it closes prints exactly one `kalfa: kalfa was stopped.` line.

### Refusals

`failure.ts`'s `Fields` grows. `field` is `"cli" | "spans"` for `bad-field` and `not-exported`, and `"cli"` alone for
`load` and `no-subcommand`, which only a subcommand's entry has. A new reason `two-stores` takes `packages` and no field.

| What stopped it               | Message                                                                                             | Law |
| ----------------------------- | --------------------------------------------------------------------------------------------------- | --- |
| `two-stores`                  | `Two packages name a store in their kalfa.spans field: <pkg>, <pkg>. Keep one.` (every one, sorted) | K26 |
| `not-exported`, field `spans` | the slice 2 text with `kalfa.spans` in place of `kalfa.cli`                                         | K26 |
| `bad-field`, field `spans`    | `<pkg>'s kalfa.spans field must be "." or a "./" path inside the package.`                          | K26 |

### Printing

- `print.ts` adds `warning(message)`: `kalfa: warning: <message>`, the message escaped by `escape`. A package name is a
  key of the root manifest, which may hold any character, so it is escaped too.

## One value traced

A repo whose `./package.json` is `{ "devDependencies": { "@demo/leak": "1.0.0", "@demo/spans": "1.0.0" } }`.
`@demo/leak` has `"kalfa": { "cli": "./cli" }` as in slice 2. `@demo/spans` has `"kalfa": { "spans": "./spans" }` and
`"exports": { "./spans": "./spans.js" }`, whose `layer` gives a tracer that keeps each span and, at its closing step,
sends the ones that ended.

1. `kalfa leak check`. `bin.ts` runs `main(["leak", "check"])`, unchanged.
2. `list`, no span: the root manifest decodes; `@demo/leak` is `{ cli: some("./cli"), spans: none }`, `@demo/spans` is
   `{ cli: none, spans: some("./spans") }`.
3. `pick`: one store, `@demo/spans`. `load`: `createRequire(<root>/package.json).resolve("@demo/spans/spans")`, then
   `import()`; the module has an own `layer` key and `Layer.isLayer` holds.
4. `around`: a new scope; `Layer.buildWithScope` builds it; the built context has `Tracer.Tracer`; `run` runs under it.
5. `cli.run` opens on the store's tracer. `cli.find` picks `@demo/leak` from what step 2 read. `cli.load`,
   `cli.command`, the handler, one `cli.print`, `cli.exit` with `process.exit.code` 1: all as in slice 2, all on the
   store's tracer. `cli.run` ends.
6. `around` closes the scope: the store's closing step runs once and finds every span ended. `main` answers 1.

Variants:

- `@demo/spans`'s import throws: standard error is `kalfa: warning: The store in @demo/spans did not load, so this
  run's spans are dropped.`, then the same lines as a repo with no store; exit code 1.
- `@demo/spans`'s Layer fails to build (no client key): no line about it; output and exit code as with no store.
- A second dependency `@demo/other` with `kalfa.spans`: `kalfa: Two packages name a store in their kalfa.spans field:
  @demo/other, @demo/spans. Keep one.`, exit code 2, no store loaded, no handler run.
- `@demo/spans`'s `layer` also gives a `Console`: the handler's `checked 2 files` still goes to standard output.

## What fact is lost if it is not recorded now

- Every span of a run: without the store they are dropped, as decision 1882 says. With it, the spans slice 2 added
  (which packages loaded, which root name ran, how many errors and warnings, the exit code, `kalfa`'s version) reach the
  span log for the first time.
- That a store did not load: the warning line is the only record, since its spans are the ones dropped.

## Generators

Every generator is an Effect `Arbitrary`, drawn as slice 2's are, in `kalfa/cli/src/store.test-support.ts` on top of
`kalfa/cli/src/run.test-support.ts`'s repo stand-in. A store is a module record in the stand-in. Its `layer` gives a
recording tracer and, at its closing step, a snapshot of every span it was given and whether each had ended. Each run
builds one case per class it lists, and a law fails when a class it lists was not reached.

- (a) no dependency has `kalfa.spans`, the run as slice 2 ran it.
- (b) one store whose Layer builds and closes, in a package of its own.
- (n) one store in the same package as a subcommand (`cli` and `spans` both).
- (p) how the run ends, crossed with (b): clean, reported, a handler failure, a bad invocation, and a refused start
  after the store was built (an entry that exports no `subcommand`).
- (c) two and three stores.
- (d) a store's entry with no `default` condition.
- (o) a bad `kalfa.spans` field in a manifest that is otherwise good: a number, no `./`, a `..` part.
- (e) a store module that throws as it is imported.
- (f) a module with no own `layer` key: none at all, and one whose `layer` is only on its prototype (a Layer that dies
  as it builds, so a read through the prototype is seen).
- (g) an own `layer` that is not a Layer: a tracer, an Effect, a function, `null`.
- (h) a Layer that fails as it builds, with a typed failure.
- (i) a Layer that dies as it builds, and one that needs a service Node's platform does not give.
- (j) a closing step that fails, and one that dies.
- (l) a Layer that gives a `Console` and a `Path` beside the tracer.
- (q) an interruption from outside: while the store builds (a Layer that never finishes), and while a handler waits.
- (t) a store package name holding a line break, ESC and U+202E, in a store whose import throws.

Each guarding check has its class, and each class passes every check before its own: (o) passes the manifest decode and
reaches the field's schema; (c) passes the field and reaches `pick`; (d) passes `pick` and reaches the resolve; (e)
passes the resolve and reaches the import; (f) passes the import and reaches the own-key read of `layer`; (g) has an own
`layer` and reaches `Layer.isLayer`; (h) and (i) pass `isLayer` and reach the build; (l) builds and reaches the take of
the tracer alone from the built context.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Kind (lint, type or test?) | Generator                                                                                                                                                                                                                              | Plant                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Where                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| K9, the store wraps the whole run: with one store, every span of the run (`cli.run`, `cli.find`, each `cli.load`, `cli.command`, the handler's own spans, each `cli.print`, `cli.exit`) is made by the store's tracer and none by the tracer the test runs under; at the store's closing step every one of them has ended; the closing step runs once, after `cli.exit` and `cli.run` end and before `main` answers; standard output, standard error and the exit code equal the same repo's run with the `kalfa.spans` field taken off. 100 runs, every class listed reached | test                       | Effect Arbitrary: Stores                                                                                                                                                                                                               | (b) build the store's Layer inside `cli.command`: `cli.find` and `cli.load` reach the test's tracer, red; (b) close the store before `cli.exit`: `cli.exit` has not ended at the close, red; (p) skip the store when a handler fails: red; (p) skip the store when a subcommand's entry is refused: red; (n) read only `kalfa.cli` of a package that has both fields: no store, red; (a) refuse a repo with no store: exit 2, red                                                                                                                                             | kalfa/cli/src/store.test.ts                  |
| K26, a store that stops the start: for each refusing class, the exit code is 2, standard error is exactly one line, `kalfa: ` and the message of the table above, naming every package, sorted; standard output is empty, no handler ran, and no store module was loaded for two stores; the line holds no path                                                                                                                                                                                                                                                               | test                       | Effect Arbitrary: Stores                                                                                                                                                                                                               | (c) take the first of two stores: exit is not 2, red; (c) name only two of three: red; (d) treat a store with no `default` condition as a warning: exit is not 2, red; (o) take any string as the field: a `..` subpath is loaded, red; (o) name the `cli` field in the message: red                                                                                                                                                                                                                                                                                          | kalfa/cli/src/store.test.ts                  |
| K27, a broken store changes nothing: for (e), (f), (g) and (t), standard error is one warning line, `kalfa: warning: ` and the escaped message naming the package, then exactly the lines of the same repo's run with no store, and the line holds no raw Cc, Cf or Cs character; standard output and the exit code equal that run; for (h), (i) and (j), standard output, standard error and the exit code all equal that run. 100 runs, every class listed reached                                                                                                          | test                       | Effect Arbitrary: Stores                                                                                                                                                                                                               | (e) refuse the start when the import throws: exit 2, red; (f) read `layer` without `Object.hasOwn`: the prototype's Layer dies at build and no warning prints, red; (g) skip `Layer.isLayer`: the build dies and the run ends 2, red; (h) let the build's failure into the run: exit 2, red; (h) warn when the build fails: standard error differs, red; (i) catch only the build's typed failure: a death while it builds ends the run 2, red; (j) let the closing step's death into the exit: exit 2, red; (t) print the warning's message raw: a line break splits it, red | kalfa/cli/src/store.test.ts                  |
| K28, only the tracer reaches a handler: with a store whose Layer gives a `Console` and a `Path` beside its tracer, what the handler prints through `Console.log` is on the run's standard output, unchanged, and the handler's `Path` resolves from the repo's root as in slice 2; the store's tracer still gets every span. 100 runs                                                                                                                                                                                                                                         | test                       | Effect Arbitrary: Stores                                                                                                                                                                                                               | (l) provide the whole built context in place of the tracer alone: the handler's line goes to the store's console, red                                                                                                                                                                                                                                                                                                                                                                                                                                                         | kalfa/cli/src/store.test.ts                  |
| K29, one line when stopped: for a run interrupted from outside while the store builds or while a handler waits, standard error ends with exactly one `kalfa: kalfa was stopped.` line, and no other line follows it                                                                                                                                                                                                                                                                                                                                                           | test                       | Effect Arbitrary: Stores                                                                                                                                                                                                               | (q) keep the interruption's line inside `cli.run` only: a stop while the store builds prints none, red; (q) add the outer line and keep the inner one: a stop while a handler waits prints two, red                                                                                                                                                                                                                                                                                                                                                                           | kalfa/cli/src/store.test.ts                  |
| K24, grown: the type of a refusal: `not-exported` and `bad-field` compile with `field: "spans"`; `two-stores` compiles with `packages` and no field; `load` and `no-subcommand` with `field: "spans"`, and `two-stores` with a field or a subpath, do not compile (`@ts-expect-error`); real values, no `declare const`                                                                                                                                                                                                                                                       | type                       | type                                                                                                                                                                                                                                   | widen `field` of `load` to `"cli" \| "spans"`: its `@ts-expect-error` is unused, tsc red; give `two-stores` an optional `field`: tsc red                                                                                                                                                                                                                                                                                                                                                                                                                                      | kalfa/cli/src/internal/failure.types.test.ts |
| K30, the real command with a real store: in a small repo on disk with `@demo/leak` and a store package `@demo/spans` whose `./spans` entry's Layer writes, at its closing step, the name of each span it was given and had ended to a file in the repo's folder, `node <kalfa/cli/src/bin.ts> leak check` prints the readable line on standard error, ends with exit code 1, and the file lists `cli.run`, `cli.find`, `cli.load`, `cli.command`, `cli.print` and `cli.exit`                                                                                                  | test                       | scenario: the real binary, a real process and a repo on disk, since what it proves is that a real `import()` of a `kalfa.spans` entry gives a Layer the run uses, and that its closing step runs before `runMain` calls `process.exit` | close the store after `main` answers, in `bin.ts`'s teardown: `process.exit` cuts the closing step and the file is missing, red                                                                                                                                                                                                                                                                                                                                                                                                                                               | kalfa/cli/src/bin.integration.test.ts        |
| K16, grown: the README's new "The store" section's `ts` example is word for word in the types file and compiles                                                                                                                                                                                                                                                                                                                                                                                                                                                               | type                       | type                                                                                                                                                                                                                                   | edit the README's store example so it differs from the types file: Package.test.ts names the block, red                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | kalfa/cli/src/README.types.test.ts           |

**Lint, type or test?** K24 and K16's compile half are shapes the compiler sees: type. Every other law is about what a
run prints, loads or answers: tests. No lint rule changes: `kalfa/cli` gains no import, and the import rules from slice
1 already hold.

**Where they run.** K9 and K26 to K29 run on every pull request in memory: the `Packages` stand-in, `TestConsole`, the
effect/cli test platform and recording tracers. K30 is one more law in the one `.integration.` file slice 2 made. No
stand-in will do for it, since the in-memory run has no `process.exit` to race and no real `import()`. The laptop refuses
that file by name (`vitest.hostrun.ts`), so it runs in CI, and in a proof run the lead starts before merge. No law is
host-only: K30 spawns `node` in a temp folder and needs no signal, launchd entry or app.

**Run time.** Each case is one in-memory run plus one baseline run of the same repo with no store. At four dependencies
and four reports a run, each law stays under about 20 s at full depth; the tests step times each law once with
`FABRIKA_TEST_DEPTH=full` and splits a law by class when it passes 20 s.

## Criteria and laws

| Criterion of ticket 2076                                                                                                                                 | Laws     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| A tracer that cannot reach its store changes neither output nor exit code; a test with a failing tracer shows it                                         | K27      |
| `kalfa.spans` names the store's entry, which exports `layer`, a Layer that gives the tracer; with none, spans go nowhere                                 | K9, K27  |
| The entry is resolved with `createRequire` from the root manifest and loaded with `import()`; no `default` condition stops the start, naming the package | K26, K30 |
| Two stores stop the start with exit code 2, naming both; one test shows it                                                                               | K26      |
| A store that fails to load prints a warning and the run goes on; one whose Layer fails to build drops the spans                                          | K27      |
| The store's Layer wraps the whole run; `cli.find`, the subcommand's spans and `cli.run` reach its closing step                                           | K9, K30  |
| Each step traced as `cli.<call>`, spans to whatever tracer the run is given (the store part)                                                             | K9, K28  |

The ticket's other criteria closed with slices 1 and 2. When this slice lands the lead closes the ticket.

## Files

| File                                         | Owner | Product lines expected | Change                                                                                                                                                |
| -------------------------------------------- | ----- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/cli/src/internal/store.ts              | build | 55                     | new: `Store`, `pick`, `load`, `around`                                                                                                                |
| kalfa/cli/src/internal/find.ts               | build | 15                     | `Listed`, `list` without a span, and `find` picking from what `list` read                                                                             |
| kalfa/cli/src/internal/manifest.ts           | build | 12                     | `fields`: the `kalfa` field's `cli` and `spans`, each decoded apart, in place of `cli`                                                                |
| kalfa/cli/src/internal/failure.ts            | build | 12                     | `two-stores`, and `field: "cli" \| "spans"` for `bad-field` and `not-exported`                                                                        |
| kalfa/cli/src/internal/print.ts              | build | 5                      | `warning`                                                                                                                                             |
| kalfa/cli/src/internal/run.ts                | build | 20                     | `main` reads, picks, loads and runs `cli.run` under `around`; the stop line moves to the outside                                                      |
| kalfa/cli/README.md                          | build | docs                   | a section "The store": the field, what the entry exports, one `ts` example, what happens when it is broken, that its closing step bounds its own wait |
| kalfa/cli/GLOSSARY.md                        | build | docs                   | **Store**, below                                                                                                                                      |
| kalfa/cli/src/store.test.ts                  | tests | tests                  | new: K9, K26 to K29                                                                                                                                   |
| kalfa/cli/src/store.test-support.ts          | tests | tests                  | new: the Stores generator and the recording store                                                                                                     |
| kalfa/cli/src/run.test-support.ts            | tests | tests                  | exports the stand-in, the recording tracer and `runOn` with a store in the repo; no law changes                                                       |
| kalfa/cli/src/internal/failure.types.test.ts | tests | tests                  | K24 grown                                                                                                                                             |
| kalfa/cli/src/bin.test-support.ts            | tests | tests                  | the fixture package `@demo/spans`                                                                                                                     |
| kalfa/cli/src/bin.integration.test.ts        | tests | tests                  | K30                                                                                                                                                   |
| kalfa/cli/src/README.types.test.ts           | tests | tests                  | the README's store example, word for word                                                                                                             |
| kalfa/cli/src/Package.test.ts                | tests | tests                  | no change expected: it already checks that every README block is in the types file                                                                    |
| kalfa/cli/src/run.test.ts                    | tests | tests                  | no change: K1 to K8 and K18 run as they are and must stay green                                                                                       |
| package.json                                 | tests | tests                  | no change: the root manifest is named only as the file `kalfa` reads in a repo                                                                        |

## Existing tools

- kalfa/cli/src/internal/store.ts: searched `kalfa/telemetry` (a glossary only, no code), Effect's
  `observability/OtlpTracer.ts` (a store itself, the kind a `kalfa.spans` entry exports, not a loader of one), Effect's
  `Layer.buildWithScope`, `Scope` and `Context.getOption` (used), `@effect/opentelemetry` (installed; an exporter, the
  store's business) and npm's `require-in-the-middle` and `import-in-the-middle` (from memory; they patch modules,
  which nothing here needs). The load reuses `Packages.load` and `specifier` from slice 2. New, about 55 lines.
- `fields` in `kalfa/cli/src/internal/manifest.ts`: searched the file's own `cli`, which it replaces, and the `Subpath`
  schema, reused. Grown, not new.
- `list` in `kalfa/cli/src/internal/find.ts`: searched the file's own `read` and `find`, split from them. Grown, not
  new.
- `warning` in `kalfa/cli/src/internal/print.ts`: searched the file's own `failure` and `escape`, both reused.
- The recording store in the tests: searched `run.test-support.ts`'s `recording` tracer, which it reuses.

## Calls taken

Each picks how the code does what the ticket and decision 1882 already say. Those under 80% are at the top.

- **One pull request.** 85%. About 120 product lines; the store lands whole or not at all.
- **Only the tracer reaches the run.** 85%. Under "The shape".
- **A Layer's build failure is silent; a load failure warns.** 90%, as the ticket splits them.
- **No time limit on the closing step in `kalfa`.** 80%. Effect's own OTLP Layer bounds its flush with its
  `shutdownTimeout` option, so the bound is the store's setting, in the package that builds it (Findings, 1).
- **A store and a subcommand may share a package.** 90%. Under "The shape".
- **No public export for store authors.** 80%. A store's `layer` is a plain Effect Layer; the ticket keeps `@kalfa/cli`'s
  public part to `Subcommand`, and the README says the shape in one line.
- **The stop line moves to the outside of `main`.** 85%. Under "The shape". K23, the real Ctrl-C law of slice 2, keeps
  holding: one line, exit code 2.
- **Is this a setting?** No new choice is. Which store is named by a manifest field, as the ticket says; how long a
  store waits is the store's own setting; the warning's text is the same for every repo.

## Where this departs from today's code

- `find.ts`'s reading leaves the `cli.find` span (the call at the top). `main` stops being the `cli.run` span itself and
  runs it inside `around`. No behavior of a run with no store changes, which K9's baseline and every slice 2 law check.

## Validation

- Tests step: `nice -n 15 pnpm exec vitest run kalfa/cli/src/store.test.ts` shows K9 and K26 to K29 red on the branch
  head, since `store.ts` does not exist. K24's new lines are judged by the compiler, which the lead runs. K30 is written,
  not run: the laptop refuses the `.integration.` file by name.
- Build step: `nice -n 15 pnpm exec vitest run kalfa/cli/src/store.test.ts kalfa/cli/src/run.test.ts
  kalfa/cli/src/Package.test.ts kalfa/cli/src/internal/failure.types.test.ts` green, each plant run once and undone;
  `pnpm format` and `pnpm lint`.
- The lead runs the changed-tests run and one full type check, and starts a proof run that runs
  `kalfa/cli/src/bin.integration.test.ts` (K12, K20, K22, K23 and K30) on CI before merge; none of these runs in a box.

## Size

1. The store: 119 lines (`store.ts` 55, `run.ts` 20, `find.ts` 15, `manifest.ts` 12, `failure.ts` 12, `print.ts` 5),
   plus two new test files, three grown test files, the README section and the glossary term.

About 3 agent hours for tests, build and review, 75% sure. The doubt is K29 and K30: K29 interrupts a run from outside
in memory, and K30 grows a fixture repo whose store writes a file, which may take a round in CI. Basis: the slice 1 and 2
plan's figure of about $8 a step for Opus steps. Steps: tests, build, review, plus one likely send-back of the build.

Estimate: 4 steps, $32

## New names

- `Listed`, `list` in `internal/find.ts`; `fields` in `internal/manifest.ts`; `Store`, `pick`, `load`, `around` in
  `internal/store.ts`; `warning` in `internal/print.ts`; the reason `two-stores`. Code names inside the package.
- `kalfa.spans`: the manifest field the ticket names.
- `K9`, `K26` to `K30`: law ids in `kalfa/cli`, none of them in use there (K9 was kept for this slice by the slice 2
  plan and never written).

## Records

- `kalfa/cli/GLOSSARY.md`, under Language, **Store**, new, Telemetry's word as CLI uses it: "Where the command's finished
  spans go for one run. A direct dependency names the entry point that builds it in its `kalfa.spans` field; with none,
  the spans go nowhere." _Avoid_: span store, exporter, sink, backend. Its line links Telemetry's glossary for the word.
- `kalfa/cli/README.md`: the section "The store".
- No decision record: decision 1882 and the ticket settle every call here, and the calls under 80% each change one
  function before any store package exists.

## What this cannot tell us

- How a real store behaves: no `kalfa.spans` package exists yet. The laws use recording stores, and K30's fixture writes
  a file. The span log store over the signed-in connection is Telemetry's ticket.
- How long a run waits at the end for a store that cannot reach the app: that is the store's own bound, and no law
  times it.
- A tracer that throws inside a span call during the run (the call at the top): no class draws one.
- The time spent reading manifests: it is in no span (the call at the top).
- Whether the one-file bundle of slice 2 sees a store built on the repo's own copy of Effect: the string keys of
  `Tracer.Tracer` and `Layer`'s type id say yes, but this slice runs no bundle.

## Open questions

None.

## Findings

1. **A store package must bound its own closing step.** Decision 1882 says a run with the app out of reach drops its
   spans and still runs. `kalfa` waits for the store's closing step, as OpenTelemetry's shutdown does, so a store that
   waits forever for the app would hold the command open. Effect's `OtlpTracer.layer` has `shutdownTimeout` for this.
   The Telemetry build ticket that writes the `kalfa.spans` entry should take a time limit from a setting. This was the
   slice 2 plan's Finding 3; it still has no ticket.
2. **Ticket 2077 edits the same function as this slice's neighbor.** https://github.com/kamp-us/tea-fabrika/issues/2077
   (a failure that carries its diagnostic ends 1) changes `failedWith` and the outcome in `kalfa/cli/src/internal/run.ts`,
   which this slice also edits around `main`. Its data source, https://github.com/kamp-us/tea-fabrika/pull/2378 (a
   settings error carries its diagnostic), is in the merge queue. Neither waits on the other, but the second to land
   rebases on the first.
