Approved by the lead agent, builds 0054, 0555, 0579, 0584, 0589 and 0594; body 3593abf66fa8
Plancheck-Version: 3

# Plan: the mock sweep in `libfabrika/src/node/dev`, in next/: 15 spies and 2 call matchers go, `process.kill` moves behind a `Signals` service, and lint holds the folder at zero (ticket 1067)

This is `next/` only. Today's app is not touched. It builds
(no `vi.spyOn` in a test: the call goes
through a service and the law's layer records it) and
(the `Recorder` is our one way to
watch calls), for one folder of the sweep that
[the recorder plan](./recorder-PLAN.md#size) lists:
`next/packages/libfabrika/src/node/dev`. Amendment 2026-11-15: it also builds

(libfabrika writes output only through Effect's `Console`, law M3) and follows
and
[0018](../../../.kalfa/decisions/0018-cloudflare-only-through-alchemy.md).

```ts
// The whole idea, on the L6 law of local-dev.laws.test.ts. A sketch, not compiled.
// Before: the test framework patches the global, and the law reads `any` args.
const kill = vi.spyOn(process, "kill").mockImplementation(refuses(code));
yield * signal(pid, name).pipe(Effect.exit);
expect(kill.mock.calls).toEqual([[pid, name]]);

// After: `signal` asks for the `Signals` service, and the law records its calls, typed.
const signals = SignalsTest.layer({ fails: { send: new SignalError({ reason }) } });
yield * signal(pid, name).pipe(Effect.exit);
expect(yield * Recorder.calls(Signals)).toEqual([{ method: "send", args: [pid, name] }]);
// ...all inside Effect.provide(signals)
```

## Doubts, read these first

- **The recorder plan's row is half wrong for `fetch` (95%).** It says all 15 spies need a product
  change first. The 7 `fetch` spies do not: `startDev` already reaches `fetch` through Effect's
  `HttpClient` (`next/packages/libfabrika/src/node/dev/dev.ts:156`). The laws spy on the global only
  because `dev-client.test-support.ts:10` builds the `FetchHttpClient.Fetch` reference as "call
  whatever `globalThis.fetch` is now". The fix is in that test file: each law provides its own
  `Fetch` function. No product line changes for `fetch`.
  **Amendment (2026-11-15, merge session rulings).** Both open questions were answered; the two
  doubts below are kept as written, each marked. Coverage is never lost (ruling 4). The lock refuses
  all five methods with node's M1 as its law (ruling 2), which raised open question 3 for the merge
  session; the laptop lead answered it the same day (no interim lock, and this folder's lock stays
  out of this sweep). The slice lands on the sweep's one fold branch (ruling 1).

- **The watch law's `console.warn` spy needs an owner answer (open question 1).** (Answered
  2026-11-15: `watch.ts` takes app-e2e's answer for `bundle.ts`, routing Rolldown's warnings
  through Effect's `Console`. The `logLevel: "warn"` and debug-log lean is marked wrong.) Rolldown,
  an outside package, writes its warnings straight to the global `console` (its `defaultPrintLog`
  in `rolldown@1.2.13`, `dist/shared/create-bundler-option-*.mjs`). No Effect service sits in
  between, so the only way to keep that law's leak check without a spy is a product change to how
  `watch.ts` hands Rolldown's logs on. That is a choice about product behavior. The lean is
  below; the slice holds that one hit, and the folder's lock, until the owner answers.
- **The secrets law watches less after the change (open question 2, 75%).** (Answered 2026-11-15:
  not acceptable; the lean goes. Nothing the spies saw goes unseen, see "`console`: Effect's own
  `Console`".) Its five `console` spies catch a write to the global `console` from any code on the
  path, an outside package's included. Effect's `TestConsole` catches only what goes through
  Effect's `Console`. This plan closes the gap for our own code with a lint rule
  (`eslint/no-console`, at zero in libfabrika's product files today), but an outside package that
  calls `console.log` itself is no longer seen. 0555 bans the spy, so this follows from it, but it
  narrows what a law checks, so the owner hears of it.
- **The lock stays out of this sweep (amendment 2026-11-15, the laptop lead's ruling; this closes
  open question 3).** The six `vi.stubEnv` calls go in this slice and the `rolldown` mock takes
  0555's exception line, but `supervision-spans.integration.test.ts` keeps a `cloudflare:workers`
  mock that waits on 0042's Alchemy work, so the folder cannot reach zero, and no narrower interim
  lock is allowed. See "The other `vi` hits 0555 bans".
- **The order with the Reflect ban's slice 9 (80%).** Both touch `dev.ts`,
  `dev-control.laws.integration.test.ts`, `dev-secrets.laws.integration.test.ts` and
  `watch.laws.integration.test.ts`. This slice goes first: it waits on nothing, and slice 9 waits on
  the quotas slice ([#1366](https://github.com/kamp-us/tea-fabrika/pull/1366)). See "Order".

## What changes, in one paragraph

On main at `f7169af`, the folder has 15 `vi.spyOn` calls (`fetch` 7, `process.kill` 6, `console`
2), 2 `toHaveBeenCalled*` matches and no `vi.fn`. The 7 `fetch` spies become a `Fetch` function
each law provides. The 6 `process.kill` spies and both matchers go once `signal` in `local-dev.ts`
reaches the OS through a new `Signals` service, whose Node layer is the one place that calls
`process.kill`; the laws record it with `Recorder.layer`. The 2 `console` spies become Effect's
own `TestConsole` (the secrets law) and, after the owner's answer, a Rolldown `onLog` handler that
hands each warning's code to Effect's logger (the watch law). Then `vitest/no-restricted-vi-methods`
turns on for the folder, refusing `vi.fn`, `vi.spyOn` and `vi.stubGlobal`, and `eslint/no-console`
turns on for libfabrika's product files. The folder's 6 `vi.stubEnv` and 2 `vi.mock` calls are not
in this slice: they wait for 0555's `Config` slice and for 0042's Alchemy work, and join the same
lock block when they reach zero.

## How others do it

- **Effect's own `fetch` stand-in.** `FetchHttpClient.Fetch` is a `Context.Reference` to a `fetch`
  function (`node_modules/effect/src/http/FetchHttpClient.ts:35`, effect 4.1.3). Effect's tests
  provide their own function there; 0555 names it as the way, and `next/` already does it in 3
  places.
- **Effect's own console stand-in.** `Console.Console` is a `Context.Reference` whose default is
  `globalThis.console` (`node_modules/effect/src/Console.ts:86`), and Effect's built-in loggers
  write through it (`Logger.ts:340`). `TestConsole.layer` (`src/testing/TestConsole.ts:300`,
  marked unstable) records every method call and reads back `logLines` and `errorLines`.
- **Signals to a pid.** Effect 4.1.3 has no service that signals an arbitrary pid: its
  `ChildProcessSpawner` handle's `kill` reaches only a process it spawned itself, and the workerd
  here is started by Alchemy's local provider, so only its pid reaches us. Erlang/OTP keeps the OS
  edge in one port module, and a supervisor ends a child by message, never by a global
  (`supervisor` shutdown: `brutal_kill` or a timeout then `kill`); `terminate` here already
  follows that shape. The known way left is a service at the edge, one per.
- **Rolldown's logs.** Rolldown follows Rollup's `onLog(level, log, defaultHandler)`: given a
  handler, Rolldown calls it for each log at or above `logLevel`, and prints only if the handler
  calls `defaultHandler` (Rollup docs, "onLog"; read in the installed `rolldown@1.2.13`, not
  fetched).

## The shape

### `Signals`, the one way `next/` signals an OS pid

```ts
// next/packages/libfabrika/src/node/dev/Signals.ts: the contract only. A sketch.
import { Context, Effect, Schema } from "effect";

/** A signal the OS refused: `missing` when the pid has no process (ESRCH), `refused` for any other. */
export class SignalError extends Schema.TaggedError<SignalError>()("SignalError", {
  reason: Schema.Literals(["missing", "refused"]),
  /** The error the OS call threw, kept in memory for diagnosis. */
  cause: Schema.optional(Schema.Defect()),
}) {}

export class Signals extends Context.Service<
  Signals,
  {
    /** Sends one signal to one OS process. It checks nothing about the pid. */
    readonly send: (pid: number, signal: "SIGTERM" | "SIGKILL") => Effect.Effect<void, SignalError>;
  }
>()("@kampus/libfabrika/node/dev/Signals") {}
```

```ts
// next/packages/libfabrika/src/node/dev/internal/signals.ts. A sketch.
const isMissing = Schema.is(Schema.Struct({ code: Schema.Literal("ESRCH") }));

/** The service over one OS call, so its law can hand in a call that throws as Node does. */
export const make = (kill: (pid: number, signal: string) => void): Signals["Service"] => ({
  send: (pid, signal) =>
    Effect.try({
      try: () => kill(pid, signal),
      catch: (cause) =>
        new SignalError({ reason: isMissing(cause) ? "missing" : "refused", cause }),
    }),
});

// next/packages/libfabrika/src/node/dev/SignalsNode.ts. A sketch.
// The one line in next/'s product code that calls process.kill.
export const layer = Layer.succeed(
  Signals,
  make((pid, signal) => process.kill(pid, signal)),
);

// next/packages/libfabrika/src/node/dev/SignalsTest.ts, beside its service. A sketch.
export const layer = (
  impl: Layer.PartialEffectful<Signals["Service"]> = { send: () => Effect.void },
  fails: Recorder.Fails<Signals["Service"]> = {},
) => Recorder.layer(Signals, impl, { fails });
```

```ts
// next/packages/libfabrika/src/node/dev/local-dev.ts:143, after. A sketch.
// `SignalError` and `isMissing` move out; what `signal` does is the same.
export const signal = (pid: number, name: Signal): Effect.Effect<void, never, Signals> =>
  Signals.use((signals) => signals.send(pid, name)).pipe(
    Effect.catchIf(
      (error) => error.reason === "missing",
      () => Effect.void,
    ),
    Effect.orDie,
  );
```

- `startDev` (`dev.ts:140`) passes `signal` to `terminate` as today. Its requirements grow by
  `Signals` through inference, so `dev.ts` changes only its doc block, which names what to provide.
- **Who provides `SignalsNode.layer`:** the app's `next/apps/fabrika/src/instance.ts`, on its call
  to libfabrika's `start(...)`. Not `local-instance.ts:51`, though that is the app's entry: the app
  law `local-instance.integration.test.ts` calls `instance.ts`'s `startDev` straight, and that file
  is in pull request 1366's diff, which this slice may not touch. With the provide in `instance.ts`
  that law keeps passing unchanged (its own `process.kill` spy still sees the call, since
  `SignalsNode` calls the global). The app's own sweep slice moves the provide up to
  `local-instance.ts` after 1366 lands, so its law can swap `Signals` too.
- `next/packages/libfabrika/package.json` gets one export, `"./node/signals": "./src/node/dev/SignalsNode.ts"`.
- **The name.** `Signals`, a plural service name, after what it sends: POSIX's word, and
  Node's (`process.kill` sends a signal). Not `Processes` or `Kill`: in `next/`, a process is a
  running copy of a program (`.glossary/TERMS.md`), and an OS pid is not one. A glossary row says so.
- **Is this a setting?** No. Which OS call ends a process is not a person's choice.
- **What fact is lost?** None: the facts of a replace (`replacing`, `killed`) are written before
  the signal as today (`dev.ts:478`).

### `fetch`: each law hands in its own

```ts
// next/packages/libfabrika/src/node/dev/dev-client.test-support.ts, after. A sketch.
/** The entry's own client over the `fetch` a law hands in, in place of the global. */
export const fetchClient = (fetch: typeof globalThis.fetch) =>
  FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)));
```

A law that changed its spy's answer mid-run (`dev.laws.integration.test.ts:135`, `:148`, `:285`)
keeps the answer in its own world object, which its function reads. A law that counted calls
(`dev-errors.laws.integration.test.ts:80`) counts them in that function. These are plain functions
a law owns, not services, the case the Recorder pattern leaves to the law
(`.patterns/a-law-watches-calls-with-a-recorder.md`, "Where it applies").

### `console`: Effect's own `Console`

- **The secrets law** (`dev-secrets.laws.integration.test.ts:228`) provides `TestConsole.layer`
  and adds `logLines` and `errorLines` to the outputs it scans. Effect's loggers write through the
  `Console` reference, and the law already replaces the logger with its own (`:233`).
  **Amendment (2026-11-15, ruling 4):** it reads all five methods its spies read: `logLines`,
  `errorLines`, app-e2e's `warnLines`, and `infoLines` and `debugLines`, which the first slice of
  the sweep that drops a five-method `console` spy adds to the same patch (see the cloudflare
  plan's M6).
- **Outside packages on the secrets law's path (amendment 2026-11-15, ruling 4; open question 2's
  lean is withdrawn).** No write the spies saw goes unseen. tea's own warnings go through the
  pipeline plan's tea patch hook, which the secrets law sets to collect them, as that plan's L8
  does. Rolldown's go through `watch.ts`'s `onLog` into Effect's `Console`, below. The tests step
  reads, before it writes the law, every other outside package the path runs for a direct
  `console` or `process.stdout`/`process.stderr` write (`rg` over each package's installed
  `dist/`), and names each in its run row. A package found writing directly gets the same answer
  as tea: a local `pnpm patch` with a hook, and the upstream issue the same day. If one is
  found, the slice stops and the lead adds it to this plan before the law is written.
- **`eslint/no-console` at error** in `next/packages/libfabrika/src/**`, test files and test
  support left out. `rg -n '\bconsole\.'` finds 0 hits there on main, so it blocks from the start
  (0523's "block where clean"). It holds what the spy held for our own code: nothing of ours writes
  to the global `console`, so `TestConsole` sees every write of ours.
- **Raw `process.stdout` and `process.stderr` writes are banned across libfabrika** (amendment
  2026-11-15, owner ruling, relayed by the merge session, which records it as a decision): oxlint's
  built-in `eslint/no-restricted-properties`, at error, on every file under
  `next/packages/libfabrika/src` but `*.test.ts` files, and every write goes through Effect's
  `Console`. A real exception (a CLI's final output, a crash path) takes a disable line with a plain
  written reason. Law M3 holds it; it is the cloudflare plan's M13, one law for both plans. It is
  turned on at zero hits in the same fold pull request as this slice, never with a gap: whichever of
  this slice and cloudflare's slice 1 is folded first adds the entries, and the other runs M3 green
  and changes nothing. The entries go into each of the five blocks that already set
  `no-restricted-properties` for a libfabrika path, since an override replaces options (the
  cloudflare plan, "Where the entries go").

  `rg -n 'process\.(stdout|stderr)' next/packages/libfabrika/src/node/dev --glob '!*.test.ts'`
  finds none on main at `0683861`, so this folder expects no exception line. The one exception
  line in libfabrika, which this plan expects too:

  | Exception line                                                                                                       | Reason, written on its disable line                                                                                                                |
  | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `next/packages/libfabrika/src/node/client/JournalSqlite.child.test-support.ts:37`, `process.stdout.write("ready\n")` | `-- a child process's ready line on its own stdout, which the parent law reads as its start signal; it is the process's output channel, not a log` |

### The watch law's warnings (open question 1, answered 2026-11-15)

**Amendment (2026-11-15, merge session ruling 4): `watch.ts` takes app-e2e's answer for
`bundle.ts`.** Its Rolldown options get the same `onLog` that `bundle.ts` gets in the app-e2e
plan ([`mock-app-e2e-PLAN.md`](./mock-app-e2e-PLAN.md), "The shape"): each warning is printed once
through Effect's `Console.warn`, in Rolldown's format, with every file name relative to the root
and no form of an absolute path; a `MODULE_LEVEL_DIRECTIVE` log prints nothing; `debug` is dropped.
`watch.ts` imports that handler from `node/build/bundle.ts` if the app-e2e build exports it there,
or both read it from one internal file the build names; it is never written twice (80%). The watch
law provides `TestConsole.layer` and reads `warnLines` for the leak, in place of the spy. This
slice lands after the app-e2e slice, whose patch adds `warnLines`.

```ts
// next/packages/libfabrika/src/node/dev/watch.ts:121, after. A sketch, not compiled.
const out = yield * Console.Console;
watch({
  // ...as today
  logLevel: "warn", // as bundle.ts runs Rolldown, so the handler is called
  onLog: printWarning(out, root), // app-e2e's handler: Console.warn, relative names, no debug
});
```

The first lean, kept below and marked wrong, sent only each warning's code and plugin to Effect's
log at debug. `watch.ts:126` today passes `logLevel: "silent"`, so Rolldown drops every warning.
The first lean's sketch:

```ts
// next/packages/libfabrika/src/node/dev/watch.ts:121, after. A sketch, not compiled.
const run = Effect.runForkWith(yield * Effect.context<never>());
watch({
  // ...as today
  logLevel: "warn",
  // Each warning's code and plugin go to Effect's log at debug; its message, frame and location
  // can quote the source, so they never leave. The default handler is never called, so Rolldown
  // prints nothing.
  onLog: (level, log) => {
    run(
      Effect.logDebug("rolldown").pipe(
        Effect.annotateLogs({ level, code: log.code ?? null, plugin: log.plugin ?? null }),
      ),
    );
  },
});
```

Under the first lean the law read Effect's log through a `Logger` layer. Under the ruled shape
(amended 2026-11-15) it reads `TestConsole.warnLines`. Either way its existing
`vi.mock("rolldown")` wrapper (the one exception 0555 keeps: the law of the one file that wraps an
outside package) also wraps the `onLog` it is handed, so it sees whether Rolldown's default handler
was ever called, which would print past `Console`.

## The other `vi` hits 0555 bans (amendment 2026-11-15, laptop lead's ruling)

The laptop lead ruled that `vi.mock`, `vi.doMock` and `vi.stubEnv` are 0555's own targets, so this
sweep fixes those hits too, and that a folder's lock lands whole in the one fold pull request only
once the folder is at zero. No interim narrower lock: that would be a list letting broken code pass. Counted on main at `0683861`
with `rg -o 'vi\.(mock|doMock|stubEnv)\('` over the folder: 2 `vi.mock`, 0 `vi.doMock`, 6
`vi.stubEnv`.

| What it replaces                   | Calls | Where                                                                                                               | In this sweep?                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vi.stubEnv("FABRIKA_HOME", home)` | 6     | `dev.laws.integration.test.ts` 2, `dev-errors.laws.integration.test.ts` 3, `dev-secrets.laws.integration.test.ts` 1 | yes, this slice: the law provides the home with `ConfigProvider.layer(ConfigProvider.fromUnknown({ FABRIKA_HOME: home }))`. The settings command already reads it through `Config` (`node/settings/Command.ts:56`, `optional("FABRIKA_HOME")`); the tests step reads each stub's reader first, and a reader found on `process.env` moves to `Config` in the build, about 4 product lines |
| `vi.mock("rolldown")`              | 1     | `watch.laws.integration.test.ts`                                                                                    | yes, as 0555's one exception: this is the law of `watch.ts`, the one file that wraps Rolldown, so the line takes `// oxlint-disable-next-line vitest/no-restricted-vi-methods -- the law of watch.ts, the one file that wraps rolldown; nothing below it to swap`                                                                                                                        |
| `vi.mock("cloudflare:workers")`    | 1     | `supervision-spans.integration.test.ts:34`                                                                          | **no**: [0018](../../../.kalfa/decisions/0018-cloudflare-only-through-alchemy.md) reaches the platform module through Alchemy, and 0555 names that move as its own work, which has no plan yet                                                                                                                                                                                           |

**So the folder cannot reach zero in this sweep, and its lock stays out.** The block M1 describes
is the shape it lands with, whole, for `node/dev/**`, on the day the `cloudflare:workers` mock
goes; it does not land in this sweep, and M1 waits with it. M2 (`no-console`) and M3 (the
`process` writes, 0592) are not `vi` locks and land as planned. The cloudflare plan's finding row
`2026-11-15-cloudflare-workers-mocks-have-no-slice` names the Alchemy work; this folder's one mock
is part of it.

## One value traced: a replace whose old process has already gone

1. The memory sampler in `startDev` reads 600 MB for pid 27001 against a 500 MB limit and calls
   `replace` (`dev.ts:517`).
2. `terminate` folds `replacing`, `record` writes the `replacing` fact, then it runs
   `signal(27001, "SIGTERM")`.
3. `signal` asks for `Signals` and runs `send(27001, "SIGTERM")`. In the app, `SignalsNode.layer`
   answers: `process.kill` throws `{ code: "ESRCH" }`, `make` turns it into
   `SignalError { reason: "missing" }`.
4. `signal` catches `missing` and succeeds: the process has already gone.
5. In a law, `SignalsTest.layer({}, { send: new SignalError({ reason: "missing" }) })` answers in
   step 3 instead, and records `{ method: "send", args: [27001, "SIGTERM"] }`. The law reads it with
   `yield* Recorder.calls(Signals)` inside the same provide.

## Each call, what it watches and what replaces it

Counted on main at `f7169af` with `rg -n 'vi\.fn\(|toHaveBeenCalled|spyOn\('` in the folder.

| Call                                              | Watches                                               | Replaced by                                                              |
| ------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------ |
| `dev-errors.laws.integration.test.ts:48`          | `fetch`, and whether it was called                    | the law's `Fetch` function, which counts                                 |
| `dev-errors.laws.integration.test.ts:154`         | `fetch`                                               | the law's `Fetch` function                                               |
| `dev-errors.laws.integration.test.ts:158`, `:208` | `process.kill`, `not.toHaveBeenCalled`                | `SignalsTest.layer()`; `Recorder.calls(Signals)` is `[]`                 |
| `dev-control.laws.integration.test.ts:286`        | `fetch`, with the URL and body                        | the law's `Fetch` function, pushing to `sent` as today                   |
| `dev-control.laws.integration.test.ts:318`        | `process.kill`, each pid into a queue                 | `SignalsTest.layer({ send: (pid) => Queue.offer(killed, pid) })`         |
| `dev.laws.integration.test.ts:118`                | `process.kill`, read at `:212` and `:256`             | `SignalsTest.layer()`; `Recorder.calls(Signals, "send")`                 |
| `dev.laws.integration.test.ts:119`                | `fetch`, its answer changed at `:135`, `:148`, `:285` | the law's `Fetch` function over the law's world                          |
| `dev.laws.integration.test.ts:413`                | `fetch`, with port and time                           | the law's `Fetch` function                                               |
| `dev.laws.integration.test.ts:441`                | `process.kill`, with time, and ends the old process   | `SignalsTest.layer({ send })`, the stateful part kept in the law's world |
| `dev.laws.integration.test.ts:790`, `:810`        | `process.kill`, `not.toHaveBeenCalled`                | `SignalsTest.layer()`; `Recorder.calls(Signals)` is `[]`                 |
| `dev.laws.integration.test.ts:795`                | `fetch`                                               | the law's `Fetch` function                                               |
| `dev-secrets.laws.integration.test.ts:163`        | `fetch`, its headers and body                         | the law's `Fetch` function                                               |
| `dev-secrets.laws.integration.test.ts:229`        | `console.log`, `info`, `warn`, `error`, `debug`       | `TestConsole.layer`, plus `eslint/no-console`                            |
| `watch.laws.integration.test.ts:241`              | `console.warn`, for leaks                             | open question 1                                                          |
| `local-dev.laws.test.ts:132`                      | `process.kill`, throwing as Node does                 | L6a and L6b below                                                        |

Every law that runs `startDev` and did not spy on `process.kill` gets `SignalsTest.layer()` too,
since `startDev` now asks for `Signals`. Each layer is built per run, so no law patches a global
another law can see, which the `mockRestore` lines guarded by hand. Those `try/finally` and
`acquireRelease` restores go with their spies.

## Laws

Current rule for new or rewritten properties: use `it.prop` or `it.effect.prop`
with Schema inputs. The `fc.*` names in the rows below describe the source read for this plan,
not a future runner choice. Keep every input range, size, run count, pinned case and failure
check. Keep a fast-check input only with an explicit nearby 0411 reason for unsupported data
or an edge case. Set the shared seed 119120 once in package setup, never on a law, and verify
that moving a runner keeps the same first failing case.

| Law                                                                     | Kind                                    | Generator                                                                                       | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Plant                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1                                                                      | lint                                    | lint                                                                                            | `vitest/no-restricted-vi-methods` refuses `vi.fn`, `vi.spyOn` and `vi.stubGlobal` in `next/packages/libfabrika/src/node/dev/**`; `vi.stubGlobal` too, so a spy does not move to a global stub. Amendment 2026-11-15 (ruling 2): this is node's M1 for the folder; every file at zero for all five also refuses `vi.mock`, `vi.doMock` and `vi.stubEnv`; where the five files with `vi.mock` or `vi.stubEnv` keep their lock meanwhile is open question 3; answered 2026-11-15 by the laptop lead: M1 does not land in this sweep, since the folder keeps a `cloudflare:workers` mock, and no interim block is allowed | node's `VI_METHODS` set in `oxlint-plugins/builtin-plants.ts`, with this plan's `vi.stubGlobal` line added to it (amended 2026-11-15; was a `VI_SPY` plant of its own); `plants.test.ts` runs its lines in every path of every block. Plant: drop the folder from the block, and its line is not refused. Amendment 2026-11-16 (lead ruling): the lock is the pair, and this law also runs `VI_PROPERTIES` (see the lock's amendment): drop the block's `vi` entries from `eslint/no-restricted-properties`, and its chained lines are not refused, red |
| M2                                                                      | lint                                    | lint                                                                                            | `eslint/no-console` refuses `console.*` in libfabrika's product files and takes it in a test file                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | a `NO_CONSOLE` plant, run in a product path and a test path. Plant: widen the block to test files, and the test line is refused                                                                                                                                                                                                                                                                                                                                                                                                                         |
| M3                                                                      | lint                                    | lint                                                                                            | (amendment 2026-11-15, owner ruling) `eslint/no-restricted-properties` refuses `process.stdout` and `process.stderr` in every libfabrika file but a `*.test.ts` file, in each of the five blocks that set the rule for a libfabrika path, and the one exception line above is the only disable line that names those entries; the cloudflare plan's M13                                                                                                                                                                                                                                                               | the planted lines `process.stdout.write(secret)` and `process.stderr.write(secret)` in a `node/dev` product path and in a `*.test-support.ts` path, refused, and in a `*.test.ts` path, taken. Plants: drop the two entries from one block, and that block's planted write is taken; add `process.stdout.write(bearer)` to `dev.ts`, and `pnpm lint` is red                                                                                                                                                                                             |
| L6a                                                                     | test                                    | Effect Arbitrary: SignalCase                                                                    | `signal` succeeds on `missing`, dies on `refused`, and sends exactly one `send(pid, name)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | let `missing` escape `signal`, or swallow `refused` too (the L6 plant of today)                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| L6b                                                                     | test                                    | Effect Arbitrary: Thrown                                                                        | `make` over a call that throws answers `missing` only for `{ code: "ESRCH" }` and keeps the thrown value as `cause`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | classify by `message` in place of `code`, or answer `missing` for any error                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| L6c                                                                     | test, `SignalsNode.integration.test.ts` | vector: one real ESRCH from Node, a child this law spawned and waited for                       | `SignalsNode.layer`'s `send` to a child this law spawned and waited for fails as `missing`: the shape `{ code: "ESRCH" }` that L6b assumes comes from a real Node, as a `vector:`                                                                                                                                                                                                                                                                                                                                                                                                                                     | drop the `catch` in `make`, and the ESRCH dies as a defect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| The rewritten laws                                                      | test                                    | scenario: each law's own generators, unchanged                                                  | each keeps its title and its claim, watched through `Fetch`, `Recorder.calls(Signals)` or `TestConsole`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | each keeps its named plant (`dev.laws:529` L7, `:627` L8, `:778` L13, `dev-control:575`, `dev-secrets:497`). The two unnamed ones: dev-errors' offline law, "dial in offline mode", red on the count; its RSS law, "signal when the sample fails", red on `Recorder.calls(Signals)`                                                                                                                                                                                                                                                                     |
| The secrets law, new plant [secrets]                                    | test                                    | fc.record: the existing generated word, pass and moves, unchanged, 3 runs fast and 15 runs full | a `Console.log` of the bearer on the path is caught                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | add `yield* Console.log(bearer)` in the control call, and `logLines` holds it                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| The secrets law, more plants [secrets] (amendment 2026-11-15, ruling 4) | test                                    | fc.record: the existing generated word, pass and moves, unchanged, 3 runs fast and 15 runs full | a bearer written through `Console.warn`, `Console.info` or `Console.debug`, or in a tea warning, is caught                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | add each write on the path in turn: red only through `warnLines`, `infoLines`, `debugLines` and the tea hook's list, one plant each                                                                                                                                                                                                                                                                                                                                                                                                                     |
| The watch law (amendment 2026-11-15, ruling 4)                          | test                                    | scenario: the law's own generators, unchanged                                                   | a Rolldown warning on the watch path reaches `TestConsole.warnLines` once, relative to the root, with no absolute path, and the default handler is never called                                                                                                                                                                                                                                                                                                                                                                                                                                                       | print the absolute importer: red; call Rolldown's default handler: red through the wrapper                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

```ts
// The two new laws' input Schemas, in their test files. A sketch.
const SignalCase = Schema.Struct({
  pid: Schema.Int.check(Schema.isBetween({ minimum: 30_000, maximum: 39_999 })),
  name: Schema.Literals(["SIGTERM", "SIGKILL"]),
  reason: Schema.Literals(["missing", "refused"]),
});
// What a throwing OS call can hand `make`: an errno-shaped object, or anything else.
const Thrown = Schema.Union([
  Schema.Struct({ code: Schema.Literals(["ESRCH", "EPERM", "EINVAL"]), message: Schema.String }),
  Schema.String,
  Schema.Null,
]);
```

- **L6c sends a real process signal.** Amendment 2026-11-16: under, it runs on eligible disposable
  Linux or macOS CI, with proof before the first review. It never runs on the owner's
  laptop. The selected runner must support its dependencies, isolation and cleanup. It signals
  only its own child, already waited for. Why no stand-in will do: it checks what Node really
  throws, which L6b's inputs copy.
- No law is loosened and none is deleted. A law that passed only because of a spy is rewritten to
  watch the real call, as listed above.
- `vi.fn` has no call in the folder today; M1 refuses it so none comes back, as 0579 says the
  Recorder replaces it.
- **What M1 may miss, untested:** a renamed import, `import { vi as v }`, which 0555 asks a plant
  for. The tests step plants it and writes down what oxlint does. If oxlint takes it, that is a
  finding row, not a fix here.

**Amendment (2026-11-16, lead ruling): the lock is a pair.** oxlint's
`vitest/no-restricted-vi-methods` does not refuse a call chained onto the `vi` call, in oxlint
1.90.0 (the lockfile's) and 1.93.0 alike: `vi.spyOn(console, "warn").mockImplementation(() => {})`
and `vi.fn().mockReturnValue(1)` pass, while the same call in parentheses is refused. The proof is
the last `false` lines of `VI_METHODS` in `oxlint-plugins/builtin-plants.ts` on
`fabrikalfa/mock-app-e2e-s1` at `f02b31948`, and the row
`field/runs/2026-11-15-mock-app-e2e-tests1.json`. So every block of the lock sets two of oxlint's
own rules over the same files: `vitest/no-restricted-vi-methods`, kept on as it is, and the
built-in `eslint/no-restricted-properties` with one `object: "vi"` entry for each member the
block bans, each with the same message as that member's entry in the vitest rule.
`no-restricted-properties` matches the member access `vi.spyOn` itself, so it refuses the call
with another call chained on; the vitest rule keeps what only it sees, such as `v.spyOn` after
`import { vi as v }`. Both are trusted rules, as
asks, and no rule of ours is
written. The upstream issue is [oxc#29656](https://github.com/oxc-project/oxc/issues/29656),
filed by the lead: `vitest/no-restricted-vi-methods` misses chained calls. The
`no-restricted-properties` half stays until oxc fixes it.

The folder's lock still does not land in this sweep (the laptop lead's ruling of 2026-11-15); this is the shape it lands with, whole, the day the folder is at zero.

```jsonc
// .oxlintrc.json, the lock as a pair (amendment 2026-11-16, lead ruling). A sketch; `stubGlobal` is in it, since this folder's vitest list holds it.
{
  "files": ["next/packages/libfabrika/src/node/dev/**"],
  "rules": {
    // Kept on as it is: the same members, with the same messages as below.
    "vitest/no-restricted-vi-methods": [
      "error",
      {/* fn, mock, doMock, spyOn, stubEnv, stubGlobal */},
    ],
    "eslint/no-restricted-properties": [
      "warn",
      // Written out again, since an override replaces options: the `JSON.parse` entry, and on the folder's files but `*.test.ts` M3's two `process` entries, the way M3 leaves test files out.
      {
        "object": "vi",
        "property": "fn",
        "message": "A stand-in for a platform object is Stub.make; a watched call is a Recorder.",
      },
      {
        "object": "vi",
        "property": "mock",
        "message": "Give the code a service and provide a test layer.",
      },
      {
        "object": "vi",
        "property": "doMock",
        "message": "Give the code a service and provide a test layer.",
      },
      {
        "object": "vi",
        "property": "spyOn",
        "message": "Put the call behind a service and record it with a Recorder.",
      },
      {
        "object": "vi",
        "property": "stubEnv",
        "message": "Read through Config and provide a ConfigProvider layer.",
      },
      {
        "object": "vi",
        "property": "stubGlobal",
        "message": "<the text of the vitest rule's stubGlobal entry>",
      },
    ],
  },
}
```

- **The `vi` entries join the list these files already take.** A block's options for a rule
  replace an earlier block's, they do not merge, and oxlint takes the last matching block's. So the
  lock's `no-restricted-properties` list writes out again every entry its files take today, at that
  block's level, and the lock's block sits after that block, the way the Reflect ban's blocks write
  out the `JSON.parse` entry (`.oxlintrc.json` on main at `b490a3203`). On main the folder takes the `warn` block that writes out `JSON.parse` alone; M3 adds the two `process` entries for its files but `*.test.ts`, so the lock writes those out again for the same files, in as many blocks as M3's shape needs. At `warn`, a `vi`
  fire still blocks: `pnpm lint` lets only a `JSON.parse` fire of this rule advise
  (0523, the advice map `pnpm lint` reads). No file loses an entry, and no file gains one but the
  `vi` entries. Whichever slice lands later carries the entries the others landed first: another folder's `vi` entries, or any new set. `vi.stubGlobal` gets its `vi` entry too, with its vitest message, since M1 bans it here.
- **The plant, red first.** The lock's law runs a second plant beside node's `VI_METHODS`:
  `VI_PROPERTIES`, under the code `eslint(no-restricted-properties)` as `REFLECT` is, in every
  path of every block that sets the vitest rule, through the same scenario. Refused:
  `vi.spyOn(console, "warn").mockImplementation(() => undefined)`, `vi.fn().mockReturnValue(1)`,
  and one plain call of each banned member. Taken: `vi.hoisted(() => 1)`, `vi.waitFor(() => 1)`,
  a comment, a string and `other.fn()`. A line is held by the lock when either plant refuses it.
  Red first: drop the block's `vi` entries from `no-restricted-properties`, and the two chained
  lines are not refused, so the law is red; with them back, it is green. The plants of the entries
  written out again, such as `REFLECT`, still pass in each locked path, which shows no entry was
  lost.
- **`VI_METHODS`' chained lines.** `VI_METHODS` keeps recording what the vitest rule does alone,
  so its chained lines stay `false` under its own code. They are no longer a miss of the lock: the
  pair refuses them, through `VI_PROPERTIES`.

## Files

| File                                                                         | Owner | Product lines expected | Change                                                                                                                                                                                         |
| ---------------------------------------------------------------------------- | ----- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| next/packages/libfabrika/src/node/dev/Signals.ts                             | build | 25                     | new: the contract and `SignalError`, moved from `local-dev.ts`                                                                                                                                 |
| next/packages/libfabrika/src/node/dev/internal/signals.ts                    | build | 15                     | new: `make`                                                                                                                                                                                    |
| next/packages/libfabrika/src/node/dev/SignalsNode.ts                         | build | 8                      | new: `layer`, the one `process.kill`                                                                                                                                                           |
| next/packages/libfabrika/src/node/dev/local-dev.ts                           | build | 10                     | `signal` asks for `Signals`; `SignalError` and `isMissing` go                                                                                                                                  |
| next/packages/libfabrika/src/node/dev/dev.ts                                 | build | 3                      | the doc block of `startDev` names `Signals`                                                                                                                                                    |
| next/packages/libfabrika/src/node/dev/watch.ts                               | build | 6                      | (amended 2026-11-15) `logLevel: "warn"` and app-e2e's `onLog` handler through `Console`                                                                                                        |
| patches/effect@4.1.3.patch                                                   | tests | 12                     | amended 2026-11-15, only if no earlier slice of the sweep added them: `infoLines` and `debugLines` beside app-e2e's `warnLines`, with `pnpm patch`                                             |
| patches/effect                                                               | tests | tests                  | the patch's name as pnpm writes it; the one file above                                                                                                                                         |
| patches/                                                                     | tests | none                   | the folder of the patch above; no other file in it changes                                                                                                                                     |
| scripts/effect-testconsole.test.ts                                           | tests | tests                  | with the readers above: their law, beside app-e2e's L3                                                                                                                                         |
| next/packages/libfabrika/package.json                                        | tests | tests                  | the `./node/signals` export; a package file is an exam path, so the tests step writes this line                                                                                                |
| next/apps/fabrika/src/instance.ts                                            | build | 2                      | provides `SignalsNode.layer` to `start(...)`                                                                                                                                                   |
| .glossary/TERMS.md                                                           | build | docs                   | a `Signals` row: an OS signal to a pid, not a `next/` process                                                                                                                                  |
| next/packages/libfabrika/src/node/dev/SignalsTest.ts                         | tests | tests                  | new: `layer`, over `Recorder.layer`                                                                                                                                                            |
| next/packages/libfabrika/src/node/dev/local-dev.laws.test.ts                 | tests | tests                  | L6 becomes L6a                                                                                                                                                                                 |
| next/packages/libfabrika/src/node/dev/signals.test.ts                        | tests | tests                  | new: L6b                                                                                                                                                                                       |
| next/packages/libfabrika/src/node/dev/SignalsNode.integration.test.ts        | tests | tests                  | new: L6c                                                                                                                                                                                       |
| next/packages/libfabrika/src/node/dev/dev-client.test-support.ts             | tests | tests                  | `fetchClient` takes the law's `fetch`                                                                                                                                                          |
| next/packages/libfabrika/src/node/dev/dev-errors.laws.integration.test.ts    | tests | tests                  | 2 `fetch`, 1 `process.kill`, 1 matcher                                                                                                                                                         |
| next/packages/libfabrika/src/node/dev/dev-control.laws.integration.test.ts   | tests | tests                  | 1 `fetch`, 1 `process.kill`                                                                                                                                                                    |
| next/packages/libfabrika/src/node/dev/dev.laws.integration.test.ts           | tests | tests                  | 3 `fetch`, 3 `process.kill`, 1 matcher                                                                                                                                                         |
| next/packages/libfabrika/src/node/dev/dev-secrets.laws.integration.test.ts   | tests | tests                  | 1 `fetch`, the `console` spies, a new plant                                                                                                                                                    |
| next/packages/libfabrika/src/node/dev/watch.laws.integration.test.ts         | tests | tests                  | (amended 2026-11-15) the `console.warn` spy goes for `TestConsole.warnLines`                                                                                                                   |
| oxlint-plugins/builtin-plants.ts                                             | tests | tests                  | M1's lines in node's `VI_METHODS` set (amended 2026-11-15; first a `VI_SPY` plant), and `NO_CONSOLE`; and (amendment 2026-11-16, lead ruling) the `VI_PROPERTIES` plant, the lock's other half |
| oxlint-plugins/plants.test.ts                                                | tests | tests                  | M1 and M2's scenarios, and (amendment 2026-11-15) M3's, the cloudflare plan's M13 scenario, as `REFLECT`'s at `:532`                                                                           |
| .oxlintrc.json                                                               | tests | tests                  | the two blocks; and (amendment 2026-11-15) M3's `process` entries in the five `no-restricted-properties` blocks that reach libfabrika, if cloudflare's slice 1 is not folded first             |
| next/packages/libfabrika/src/node/client/JournalSqlite.child.test-support.ts | tests | tests                  | (amendment 2026-11-15) M3's one exception: a disable line with its written reason, if cloudflare's slice 1 is not folded first                                                                 |

- **The libfabrika test** (`next/AGENTS.md`): a from-scratch client that runs a local dev brain
  needs `Signals` too, so it lives in libfabrika, and `instance.ts` only provides it.
- `node/dev` is one module with an `internal/`; `Signals.ts` is its front file, `SignalsNode.ts`
  a sibling layer file. `make` sits in `internal/` so the law L6b imports it inside its own
  module and the export is used by `SignalsNode.ts`, never only by a test.
- **Pull request 1366** has no file in this table. Its `local-instance.integration.test.ts` keeps
  its own `process.kill` spy and passes unchanged; that spy waits for the app's slice.

## Order

- **With the Reflect ban's slice 9** ([the plan](./reflect-ban-PLAN.md), the typed dev client):
  this slice first. Slice 9 waits on the quotas slice (#1366); this one waits on nothing. The
  overlaps are near but not the same lines: `dev.ts` (slice 9 types the client at `:52`, this
  slice changes a doc block at `:110`), `dev-control.laws` (slice 9's `Reflect.get` at `:241`,
  `:279`, `:470`; this slice's spies at `:286`, `:318`), `dev-secrets.laws` (`:380`, `:428` against
  `:163`, `:229`) and `watch.laws` (slice 9 makes the `Proxy` at `:69` a plain object, inside the
  same `vi.mock("rolldown")` wrapper this slice adds an `onLog` wrap to). Slice 9's plan already
  says its counts are taken again when it starts; it merges this slice and preserves both changes.
- **With the Effect-check sweep:** open pull requests
  [#1430](https://github.com/kamp-us/tea-fabrika/pull/1430) (E2, every test file here),
  [#1426](https://github.com/kamp-us/tea-fabrika/pull/1426),
  [#1457](https://github.com/kamp-us/tea-fabrika/pull/1457),
  [#1453](https://github.com/kamp-us/tea-fabrika/pull/1453),
  [#1450](https://github.com/kamp-us/tea-fabrika/pull/1450),
  [#1440](https://github.com/kamp-us/tea-fabrika/pull/1440) and
  [#1435](https://github.com/kamp-us/tea-fabrika/pull/1435) edit files of this folder, mostly import
  lines. Whichever lands second merges the latest main and preserves both changes.
- **With other folders of the mock sweep:** the first to land adds the `no-restricted-vi-methods`
  block to `.oxlintrc.json`; each later one adds its folder to the block's `files`, a one-line
  clash. `vi.mock` and `vi.stubEnv` join the block's list when the folder's last ones go.
  **Amendment (2026-11-15):** the block has all five methods from the start (ruling 2), so a file
  of this folder joins it only when the whole folder is at zero, which is not in this sweep (the
  laptop lead's ruling). This
  slice lands after the app-e2e slice, which adds `warnLines` and the `onLog` handler `watch.ts`
  reuses, and after the pipeline plan's tea patch, whose hook the secrets law sets.
- **Rewritten properties follow 0579 here:** use `it.prop` or `it.effect.prop` with Schema
  inputs and the package setup seed. Only untouched laws wait for the separate sweep; every
  rewritten law keeps its input bounds, run counts, first failing case and checks.

## Existing tools

Amendment 2026-11-16: these searches confirm the signal contract and adapters already chosen above.

- `next/packages/libfabrika/src/node/dev/Signals.ts`: searched `node/dev/local-dev.ts`, the node service definitions and Effect 4.1.3's process modules; found the existing `signal` function and private `SignalError`. Effect's `ChildProcessHandle.kill` acts on its own child handle, not an arbitrary pid supplied by Alchemy. Move the existing error into the planned service contract so the law can provide and record `send`.
- `next/packages/libfabrika/src/node/dev/SignalsNode.ts`: searched `node/dev/local-dev.ts` and Effect's `ChildProcessSpawner`; reuse the current `process.kill(pid, signal)` call in the planned Node layer. The spawner's handle-based kill cannot replace that pid-based call. The layer uses the existing `make` below; it adds no new signal policy.
- `next/packages/libfabrika/src/node/dev/internal/signals.ts`: searched `node/dev/local-dev.ts` for its ESRCH check and error translation; extract the existing `Schema.is` classification and `Effect.try` body into the already-planned `make(kill)`. No installed Effect helper supplies this code's `missing`/`refused` error shape, and the existing classification is reused unchanged.

## Calls taken

- `fetch` needs no product change, since `HttpClient` already reaches it (95%).
- `Signals` in `node/dev`, with its Node layer and a test layer beside it, builds 0555's "a call
  the law wants to watch goes through a service" (90%). The name and the one method are how the
  code does what 0555 says, not a new design call.
- `instance.ts`, not `local-instance.ts`, provides `SignalsNode.layer` in this slice, so no file of
  #1366 is touched (85%).
- M1 refuses `vi.fn` and `vi.stubGlobal` beside `vi.spyOn` (85%): 0579 says the Recorder replaces
  `vi.fn`, and 0555 says a fix does not move the swap elsewhere.
- `eslint/no-console` for all of libfabrika's product files, not only this folder (80%): the
  secrets law's path runs code from other folders, all at zero today.
- L6 splits into a law over the service, a law over the classifier, and one real-signal law (80%).

## Validation

Every local test selection first needs the lead to read its actual code, helpers and cleanup under 0594. A listed filename or an old no-host-only statement is not local clearance. Protected resource laws run only on an eligible disposable CI runner; preserve the guard and obtain their actual proof before the first review.

With concurrent workers, local safe test runs use `nice -n 19 pnpm exec vitest run
--maxWorkers=1` on the named narrow paths. Keep the repo's shared-resource caps. Planned doc
comments carry no `@stability` before the first release; citations of Effect's own source
tags are historical source facts.

The tests and build steps run the verified-safe narrow paths under the repo's machine caps,
plus `pnpm lint` (M1, M2 and the plants). Read the selected tests and their cleanup first; an
`.integration.` filename alone gives no clearance. L6c and any selected law that sends real
process signals run on eligible disposable Linux or macOS CI, never the owner's laptop, with
proof before the first review. The lead's changed-files pass uses explicit verified-safe
local paths and obtains remote proof for the signal laws separately, then runs the one type
check.

## Size

**Amendment (2026-11-15, merge session ruling 1): one pull request for the sweep.** The slice opens
no pull request of its own. It lands on the mock sweep's one fold branch, `fabrikalfa/mock-fold`,
in its one pull request (0589, amended 2026-11-15), after its own steps, one fresh agent each:
tests (the rewritten laws, L6a to L6c, M2, M3 and their plants, each run once, and (amendment
2026-11-15) the six `vi.stubEnv` calls moved to `ConfigProvider` layers and the `rolldown` exception
line), build (`Signals`, `local-dev.ts`, `watch.ts`, the provide in `instance.ts`, and any
`FABRIKA_HOME` read that must move to `Config`), and review (the slice's diff, with the
loosening check). L6c runs before the review.

1. This slice, on the fold branch: about 73 product lines (63, `watch.ts`'s 6 now that open
   question 1 is answered, and up to 4 for `Config` reads), about 270 test lines changed, 2 lint blocks and 2 plants, and the two
   `TestConsole` readers if no earlier slice added them, and (amendment 2026-11-15) the six env
   stubs moved to `ConfigProvider`, about 30 test lines and up to 4 product lines. 73 lines.

Confidence in the line counts: 75%. The doubt is how many laws that run `startDev` need a
`SignalsTest.layer()` added and how much of each `try/finally` goes with its spy.

Priced from `field/runs/` for 2026-11-10 to 2026-11-15 at list price, as the recorder plan priced
them: the tests step rewrites 6 law files and adds 3 laws and 2 lint laws, so $8; a build $5; a
review $3; one likely send-back $4. Amendment 2026-11-15: the env stubs add about $2 to the tests step.

Estimate: 4 steps, $22

## Records

- A glossary row for `Signals`, in the build.
- No decision file: this builds 0555 and 0579. The two open questions, once answered, go in as an
  amendment to this plan, and a ruling on question 2 as a line in 0555's Amendments. (Amendment
  2026-11-15: both were answered by the merge session's rulings and are amendments here; the line
  in 0555's Amendments is the merge session's to write, since it made the ruling.)

## What this cannot tell us

- Whether any block here compiles. None was compiled or run; `Effect.runForkWith` and
  `Signals.use` are as read in effect 4.1.3's source, not tried.
- Whether an outside package on the secrets law's path writes to `console` today. Nobody has
  looked yet; the tests step looks first (amended 2026-11-15), and a hit stops the slice for a patch.
- Which code Rolldown gives the watch law's duplicate-key warning. The tests step reads it from a
  real run.
- Whether oxlint's rule sees `vi` renamed on import.

## Open questions

None.

## Answered questions

3. **(Answered 2026-11-15 by the laptop lead: no interim lock, 0524; the sweep fixes the env
   stubs, the `rolldown` mock takes 0555's exception, and the folder's lock stays out because of
   its one `cloudflare:workers` mock. The lean was wrong.) For the merge session (amendment
   2026-11-15): where do the folder's five files with `vi.mock`
   or `vi.stubEnv` keep their lock until those calls go?** Ruling 2 gives every block all five
   methods. Read as written, those five files are in no block, so `fn`, `spyOn` and `stubGlobal`
   are no longer refused there, which this plan held folder-wide. That loosens M1, so it is not
   applied. Lean, 80%: keep an interim block for those files with the three methods this plan had,
   run under node's M1 plants for what it names; each file moves to the five-method block the day
   its last `vi.mock` or `vi.stubEnv` goes. The same question stands in the cloudflare and app-src
   plans. The other way: no lock in this folder until 0555's `Config` and Alchemy slices finish.

**Amendment (2026-11-15, merge session rulings):** questions 1 and 2 were answered, and both leans
were wrong. They are kept as they were asked.

1. **(Answered 2026-11-15: `watch.ts` routes Rolldown's warnings through Effect's `Console`, as
   app-e2e's `bundle.ts` does; the lean was wrong.) How should `watch.ts` hand on Rolldown's
   warnings, now that a law may not spy on `console`?** Lean (70%): Rolldown gets `logLevel: "warn"` and an `onLog` that sends each warning's code and
   plugin, never its text, to Effect's log at debug, and never prints; the law reads the log and
   checks that the default handler is never called. The other way: keep `logLevel: "silent"`, and
   the law only checks the option, which no longer catches a Rolldown that prints anyway.
2. **(Answered 2026-11-15: no; coverage is never lost, and the lean goes.) The secrets law will no
   longer see an outside package that writes to the global `console`. Is that narrowing
   acceptable?** Lean (75%): yes. 0555 bans the spy, `eslint/no-console` holds
   our own code, and the other way, running the flow in a child process and reading its output,
   costs a process per generated case.
