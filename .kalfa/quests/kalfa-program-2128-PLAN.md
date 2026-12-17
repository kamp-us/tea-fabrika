Plan carried from https://github.com/kamp-us/tea-fabrika/pull/2485, read again by the lead on 2026-11-30 against main d222f5a; builds ticket 2128
Plancheck-Version: 3

# Plan: @kalfa/program, typed errors, defects, and how a process stops (ticket 2128)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`. It is not today's frozen version and not `next/`. The
ticket is https://github.com/kamp-us/tea-fabrika/issues/2128, the second build ticket of `@kalfa/program`. Its parent
is the settled protocol, https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900 (no `errors` pipe; a typed error drops the step's writes, goes to
Effect's `ErrorReporter`, and the process keeps going; a defect ends it). It builds on the merged slice 2126
(https://github.com/kamp-us/tea-fabrika/pull/2403, merge `9a3c14d6`), whose plan is
`.kalfa/quests/kalfa-program-2126-PLAN.md`. It lands as one pull request.

```ts
import { Journal, Program, State } from "@kalfa/program";
// The whole idea, as a sketch. Read against Effect 4.1.3 and tea 0.31.0 as installed; nothing was run.
import { Effect, ErrorReporter, Schema, Stream } from "effect";

class Busy extends Schema.TaggedError<Busy>()("Busy", { id: Schema.Finite }) {}
const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

const tally = Program.make("tally").pipe(
  Program.inputs(Schema.Finite, function* (n) {
    yield* Seen.update((s) => s + n);
    if (n === 5) return yield* new Busy({ id: n }); // a typed error: this step's write is dropped, the error is reported
    if (n === 9) return yield* Effect.die("bad"); // a defect: the process ends with this Cause
    if (n === 0) return yield* Effect.interrupt; // interrupts itself: a defect too (D1)
  }),
  Program.outputs(Schema.Finite, function* () {
    return yield* Seen;
  }),
);
// tally() : <E2, R2>(input: Stream<number, E2, R2>) => Stream<number, E2, R2 | Journal>
//                                                    ^ the steps' `Busy` is no longer in the stream's error

Stream.make(1, 5, 1).pipe(
  tally(),
  Stream.runCollect, // [1, 2]: one output per step that ended well
  Effect.timeout("1 minute"), // the time limit is plain Effect
  Effect.provide(Journal.layerMemory),
  Effect.provide(ErrorReporter.layer([myReporter])), // the app's reporters hear Busy({ id: 5 }) once
);
```

## Doubts, at the top

No doubt here needs the owner. Each is a call this plan takes and builds on.

- **D1. A step that interrupts itself is a defect (85%).** This answers the design question carried on the ticket from
  the review of https://github.com/kamp-us/tea-fabrika/pull/2403: today the guard at
  `kalfa/program/src/internal/step.ts:192` turns an interrupt-only Cause back into an interrupt, tea drops an
  interrupt-only cell without a word, and the run then shows outputs as if the step had ended well. The settled
  records decide it, so it is not an owner question:
  - Program's glossary has two kinds of failure. An **Error** is a _typed_ failure, and only it keeps the process
    going. A **Defect** is "a failure no type expects. It stops the process." A self-interrupt is in no step's error
    type, so it is a defect.
  - Decision 0005 says "only a defect stops it", and the glossary's **Step** keeps writes "when it ends well". A
    self-interrupted step did not end well, so it cannot be followed by an output (law R1 of 2126), and it cannot be
    a typed error either: Effect's `ErrorReporter` skips every interrupt (`ErrorReporter.make`, installed
    `effect/src/ErrorReporter.ts`), so "report and go on" would drop it with no record, which the pattern
    `.kalfa/patterns/effect-swallowed-failures-leave-a-trace.md` forbids.
  - Effect ends a stream when one element's Effect interrupts itself, and `kalfa/cli` already treats "a handler that
    interrupts itself" as a failure of the run (`kalfa/cli/src/internal/run.ts:109`).

  The class it covers is every step whose Cause holds no typed error and no defect: an `Effect.interrupt` in the body,
  a joined child fiber that was interrupted, and any other interrupt-only Cause. It ends the process with the defect
  `program <program>: a step interrupted itself`, an `Error` whose `cause` is the step's Cause, untouched (the form of
  2126's name-clash defect, and `.kalfa/patterns/effect-errors-keep-their-cause.md`). The one part under 90% is the
  stream's end: a Die, so that it reaches others as the exit reason `defect` and a supervisor restarts it
  (decision 0007), rather than the interrupt Cause as it was, which a supervisor would read as a deliberate stop.
  What would settle it: the lead's read. Changing it later is one line and one law row (E3).

- **D2. A Cause is sorted in one order: a defect anywhere first, then a typed error, then the rest (90%).** A Cause
  with a Die is a defect, even beside a typed error. A Cause with a Fail and no Die is a typed error, even with an
  interrupt beside it. Anything else is D1's defect. This is Effect's own rule for recovering from a failure: "If the
  cause contains a defect, the handler is skipped", and "An interruption alongside a typed error does not prevent
  recovery" (`Effect.orElseSucceed`'s Gotchas, installed `effect/src/Effect.ts`).
- **D3. The report is made by the run loop, on the stream's fiber, with `ErrorReporter.report(cause)` (85%).** The
  app's reporters are in the stream's context. Reporting from the engine's error sink would also hear the cells that
  tea interrupts while the process stops, which must report nothing (law G2). Effect's `ErrorReporter.make` never
  reports one error object twice, so a step that fails twice with one shared object is reported once. That is
  Effect's behavior and is said in the README.
- **D4. tea keeps the machine running after a cell's failure reaches its error sink (85%).** Read from tea's docs, not
  run: `onError` is the "sink for runtime failures that have no caller", with phase `interpret`, and tea's
  `supervision` policy covers only a reducer throw. 2126's run loop already reads the failure after `dispatch`
  settles. Law E1 holds it: a step that ends well after a failed one must show its output. If tea stops the run
  instead, the build stops and asks; the fallback is tea's own declared failure, the Cmd's `err` channel and its
  `step_err` message, which `internal/machine.ts` already folds as "keep the Model".

## What changes, in one paragraph

The run loop in `kalfa/program/src/internal/process.ts` is the one place that decides what a failed step does, as
2126's plan said. After each `dispatch` it takes the failure its error sink kept, clears it, and sorts its Cause (D2). A
typed error is reported to Effect's `ErrorReporter` and nothing is shown, and the next message is handled from the
values before the failed step, which tea never folded. A defect ends the stream with the step's Cause, as in 2126. A
self-interrupt ends it with D1's defect. The guard at `internal/step.ts:192` goes, so every failure of a step reaches the
run loop, and an interrupt from outside still ends the process as an interrupt, because the run loop is gone by then.
The run call's stream error loses the steps' errors and keeps only the input's. Stopping adds no API: ending the input
stream, interrupting the fiber and `Effect.timeout` each get a law. The README, the glossary's Defect line and decision
0005's stale `errors` clause change with it. Out of scope, each its own ticket: `Tool.fail` (2134), `Program.init`
(2127), exit reasons and the registry (2136), recovery (2129), the ledger journal (2140), `Program.supervise`.

## How others do it

- **Erlang/OTP** (`gen_server`, https://www.erlang.org/doc/apps/stdlib/gen_server.html, read from memory, not
  fetched): an expected failure is a returned value, and the state is the one the callback returns, so a callback that
  fails leaves the old state. A failure nobody expects crashes the process ("let it crash"), and its exit reason
  reaches links and monitors. `exit(Pid, kill)` ends a process at once; a supervisor's `shutdown` asks it to stop.
  Here a typed error keeps the old values and a defect ends the process.
- **Elm** (https://guide.elm-lang.org/architecture/, read from memory, not fetched): there is no crash path. A
  command's failure comes back as a message value (`Http.Error` inside a `Result`), and `update` decides. Here the
  typed error never becomes a message: the owner ruled on 1900 that it goes to the reporter and no `errors` pipe
  exists.
- **Effect** (4.1.3, read in `node_modules/effect/src`): a `Cause` holds Fail, Die and Interrupt reasons, and
  `Cause.hasDies`, `Cause.hasFails` and `Cause.hasInterruptsOnly` read them. `ErrorReporter.report(cause)` sends a
  Cause to the current fiber's reporters, which skip interrupts and objects already reported. `Effect.interrupt` is
  `failCause(interrupt(own fiber id))`, a Cause a `catchCause` can see. `Effect.timeout` fails with
  `Cause.TimeoutError` and interrupts what it timed. A `Stream.mapEffect` element that fails ends the stream.
- **tea 0.31.0** (`dist` and `docs/reference/effect.md`): a cell whose exit is interrupt-only is dropped with no
  message and no report (`settleCellExit`), which is why a self-interrupt slipped through 2126. `stop()` interrupts
  every handler in flight and waits `disposeTimeoutMs` only for one that cannot be interrupted.

## Searched first

- Decisions read whole: 0005, 0007, 1811 and 1825. Patterns read: `effect-swallowed-failures-leave-a-trace.md` and
  `effect-errors-keep-their-cause.md`.
- `rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks` for "interrupt", "ErrorReporter",
  "exit reason", "defect", "Effect.timeout" and "shutdown". The hits are 0005, 0007, 0052, 1796, 1811, 1825 and five
  patterns; none says what a self-interrupted step is beyond the glossary's Error and Defect lines. No `experiments/`
  folder exists on main.
- The ticket and its comment, #1765 and its last comments, #1900's last comment, PR 2403's body, its review comment
  and its commits' `Survivor:` lines (the one on `step.ts:192` states the gap this plan closes).
- The code on main: `kalfa/program/src/Program.ts`, `internal/process.ts`, `internal/step.ts`, `internal/machine.ts`,
  `internal/journal.ts`, `Journal.ts`, `index.ts`, and the laws in the package's test files.
- Installed versions from the root lockfile: `effect` 4.1.3 with the repo's patch (it touches arbitrary shrinking and
  `TestConsole`, nothing used here), `@demlik/tea` 0.31.0 unpatched.

## The shape

### The run loop (`kalfa/program/src/internal/process.ts`)

```ts
// A sketch. The only new logic of this ticket; names are the build's to keep.
input.pipe(
  Stream.mapEffect((message) =>
    Effect.gen(function* () {
      yield* live.dispatch(arrival(message)).pipe(Effect.orDie);
      const cause = failure;
      failure = undefined; // one step's failure is read once
      return cause === undefined ? yield* outputs() : yield* classify(parts.name, cause);
    }),
  ),
  Stream.flattenIterable,
);

/** What a failed step does to its process (D2's order). */
const classify = (
  program: string,
  cause: Cause.Cause<unknown>,
): Effect.Effect<ReadonlyArray<never>, unknown> =>
  Cause.hasDies(cause)
    ? Effect.failCause(cause) // a defect: the stream ends with the step's Cause
    : Cause.hasFails(cause)
      ? ErrorReporter.report(cause).pipe(Effect.as([])) // a typed error: reported, nothing shown, go on
      : Effect.die(new Error(`program ${program}: a step interrupted itself`, { cause })); // D1
```

### The step (`kalfa/program/src/internal/step.ts`)

```ts
// The guard goes: every failure of the body, an interrupt-only one too, leaves as StepFailed with its whole Cause.
Effect.catchCause((cause) => Effect.die(new StepFailed({ cause })));
```

- A step's `program.step` span stays inside the catch, so Effect ends it with the step's own exit: the typed error, the
  defect, or the interrupt. That is the ticket's "a step's span records its typed error or defect", with no code of
  ours.
- An interrupt from outside reaches the cell when the process is already stopping: the stream's fiber was interrupted,
  its scope closed, and tea's `stop()` interrupted the cell. The cell's `StepFailed` then lands in the sink after the
  run loop has gone, so nothing reads it and nothing reports it (law G2).

### The public types (`kalfa/program/src/Program.ts`)

```ts
// One change on the run call: the steps' errors E leave the stream's error.
(...args: [Args] extends [never] ? [] : [args: Args]): <E2, R2>(
  input: Stream.Stream<In, E2, R2>,
) => Stream.Stream<Out, E2, Exclude<R, State.Any | State.Write> | R2 | Journal>;
```

- `Program<Name, Args, In, Out, E, R>` keeps `E`: it is still what the steps can fail with, and 2136's supervisor and
  2133's tools will read it. Only the stream stops carrying it.
- The root still exports exactly `Program`, `State` and `Journal`, and `Program` exactly `make`, `inputs` and
  `outputs`: no `errors`, no `Errors` service, no stream of typed errors, no stop call (law P2, unchanged).

### How a process stops, inside one place

| Stop       | How the app writes it             | What the process does                                                                           |
| ---------- | --------------------------------- | ----------------------------------------------------------------------------------------------- |
| gentle     | the input stream ends             | the last step runs to its end, its output is shown, then the run and its span end well          |
| hard       | the stream's fiber is interrupted | the step in flight is interrupted at once, its writes are dropped, nothing is shown or reported |
| time limit | `Effect.timeout` around the run   | as the hard stop, and the run fails with `Cause.TimeoutError`                                   |

## One value traced

The sketch's `tally`, input `1, 5, 1`, on `Journal.layerMemory`, with one reporter installed:

1. The run boots with Model `{}`. Message `1`: the step updates `seen` to 1 and ends well; tea folds
   `{ seen: 1 }`; `failure` is undefined, so the outputs run and emit `1`.
2. Message `5`: the step's buffer holds `seen = 6`, then the step fails with `Busy({ id: 5 })`. The cell dies with
   `StepFailed({ cause })`; tea reports it to the sink, which keeps the Cause; tea folds nothing, so the Model stays
   `{ seen: 1 }`. The `program.step` span ended with the `Busy` failure.
3. The run loop reads the Cause and clears `failure`. The Cause has a Fail and no Die, so `ErrorReporter.report`
   sends it to the reporter, which hears `Busy({ id: 5 })` once. Nothing is emitted.
4. Message `1`: the step starts from `{ seen: 1 }`, writes 2, ends well; the outputs emit `2`.
5. The input ends. The run ends after step 4, `program.run` ends well, and `Stream.runCollect` gives `[1, 2]`.

Had message 2 been `0`, the step would interrupt itself: its Cause is interrupt-only, so the stream ends with the
defect `program tally: a step interrupted itself`, whose `cause` is that Cause; nothing is emitted for it, the reporter
hears nothing, and message 3 never runs.

## Generators

The tests step's `draws` in `kalfa/program/src/Program.test-support.ts` (Effect's Arbitrary) gains endings and run
shapes. The plain model `expected` skips a failed step's writes and goes on. The classes each generator must reach:

- How a step ends: (t) a typed error alone; (i) a typed error with an interrupt beside it in one Cause; (m) a typed
  error with a defect beside it in one Cause, such as a fail whose finalizer dies; (d) a defect alone, a die or a
  throw before the Effect; (s) the step's body interrupts itself; (c) the step joins a child fiber that was
  interrupted.
- Across steps: (r) two failed steps in a row, then a step that ends well; (w) a failed step that wrote states that a
  later step reads; (g) the input ends right after a failed step.
- Stops: (x) the stream's fiber is interrupted while a step waits, after that step wrote; (l) a time limit falls while
  a step waits, after that step wrote and after earlier steps ended well.

## Laws

Every law runs in memory on every pull request. None is host-only and none is an `.integration.` test: the only
journal is memory and every stop is plain Effect. A reporter is Effect's `ErrorReporter.make` in
`ErrorReporter.layer`, kept in test support, which records each Cause it hears. "Nothing saved" is read from 2126's
recording journal.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Kind                                   | Generator                          | Plant                                                                                                                                                                                                                                                                                                                | Where                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| E1, a typed error is reported and the process goes on: for every generated run whose steps end well or with a typed error, the stream ends well; it emits one output after each step that ended well and none after a failed one; each output equals `expected`, which skips the failed steps' writes, so a step after a failed one reads the values from before it; no save ever holds a failed step's writes; the reporter hears each failed step's error exactly once, in order, and nothing else. 200 runs | test                                   | Effect Arbitrary: draws            | emit outputs after a failed step: (t) red; fold a failed step's writes: (w) red; never clear the kept failure after reading it: (r) red, the good step after two failed ones is taken as failed; sort `Cause.hasInterrupts` before `Cause.hasFails`: (i) red; fail the stream at its end when a step failed: (g) red | kalfa/program/src/Program.test.ts       |
| E2, a defect ends the process: a step whose Cause holds a defect, alone or beside a typed error, ends the stream with that step's Cause, untouched; no output follows it, no later step runs, nothing of it is saved, and the reporter hears nothing. 100 runs                                                                                                                                                                                                                                                 | test                                   | Effect Arbitrary: draws            | sort `Cause.hasFails` before `Cause.hasDies`: (m) red, it is reported and the run goes on; report every failure the engine's sink hears: (d) red                                                                                                                                                                     | kalfa/program/src/Program.test.ts       |
| E3, a step that interrupts itself is a defect (D1): a step whose Cause is interrupt-only ends the stream with a defect whose message is `program <program>: a step interrupted itself` and whose `cause` is the step's Cause; no output follows it, no later step runs, nothing of it is saved, and the reporter hears nothing. 100 runs                                                                                                                                                                       | test                                   | Effect Arbitrary: draws            | keep 2126's guard, which turns an interrupt-only Cause back into an interrupt: (s) red, an output follows; tell a self-interrupt by the step fiber's own id in `Cause.interruptors`: (c) red                                                                                                                         | kalfa/program/src/Program.test.ts       |
| S2, a step's span records how it ended: for every generated run, each `program.step` span ends with a success exit when the step ended well, with a failure holding the same typed error for (t), with the same defect for (d), and with an interrupt for (s); the `program.run` span ends well when only typed errors happened. 100 runs                                                                                                                                                                      | test                                   | Effect Arbitrary: draws            | wrap the `program.step` span around the catch, so it ends with `StepFailed`: (t) red                                                                                                                                                                                                                                 | kalfa/program/src/Spans.test.ts         |
| G1, the gentle stop: for every generated run, when the input stream ends the process ends after its last step: that step's output is the last element, every message was a step, and the run span has ended. 100 runs                                                                                                                                                                                                                                                                                          | test                                   | Effect Arbitrary: draws            | end the run when the input ends without waiting for the last `dispatch`: red, the last output is missing                                                                                                                                                                                                             | kalfa/program/src/Stop.test.ts          |
| G2, the hard stop: a run forked in a scope, whose step writes and then waits on a `Deferred` that never completes, is interrupted with `Fiber.interrupt`: the interrupt returns with the step's own `Effect.onInterrupt` already run, the fiber's exit is interrupt-only and holds no defect, nothing of that step is saved, nothing more is emitted, and the reporter hears nothing. 100 runs                                                                                                                 | test                                   | Effect Arbitrary: draws            | turn the run's interrupt into a defect: (x) red; report every failure the engine's sink hears: (x) red; save the step's buffer in an `Effect.onInterrupt` finalizer: (x) red; make the step cell uninterruptible: (x) red, the interrupt never returns                                                               | kalfa/program/src/Stop.test.ts          |
| G3, the time limit: the same run under `Effect.timeout(limit)` on Effect's `TestClock`, after earlier steps ended well: moving the clock past the limit fails the run with `Cause.TimeoutError`; the earlier steps' outputs and saves are kept, nothing of the waiting step is saved, and the reporter hears nothing. 100 runs                                                                                                                                                                                 | test                                   | Effect Arbitrary: draws            | save the step's buffer in an `Effect.onInterrupt` finalizer: (l) red; make the step cell uninterruptible: (l) red, the limit waits on the step                                                                                                                                                                       | kalfa/program/src/Stop.test.ts          |
| T10, the stream's error is the input's alone: the hacker's stream has error `never`; a program whose step fails with `"no"`, run on an input of error `"in"`, gives a stream of error exactly `"in"`                                                                                                                                                                                                                                                                                                           | type                                   | type                               | return `E \| E2` from the run call: both lines red                                                                                                                                                                                                                                                                   | kalfa/program/src/Program.types.test.ts |
| T1 and T8, changed: T1's stream error line reads `never`; T8 compares the two programs' error type parameter `E`, since the stream no longer carries it, and both are `"no"`                                                                                                                                                                                                                                                                                                                                   | type                                   | type                               | keep only the generator overload: the Effect line fails, red (2126's plant)                                                                                                                                                                                                                                          | kalfa/program/src/Program.types.test.ts |
| R1, changed: its typed-failure ending moves to E1; the rest of R1 stands as 2126 wrote it                                                                                                                                                                                                                                                                                                                                                                                                                      | test                                   | Effect Arbitrary: draws            | keep a failed step's writes: red (2126's plant)                                                                                                                                                                                                                                                                      | kalfa/program/src/Program.test.ts       |
| P2, unchanged: the root exports exactly `Program`, `State` and `Journal`, and `Program`'s keys are exactly `make`, `inputs` and `outputs`                                                                                                                                                                                                                                                                                                                                                                      | scenario: the package's source at head | scenario: the source files at head | add an `errors` key to `Program`: red; export an `Errors` service from the root: red                                                                                                                                                                                                                                 | kalfa/program/src/Package.test.ts       |

## Acceptance criteria and their laws

| Criterion                                                                                                                                                                         | Laws                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| No `Program.errors` pipe is exported: a program has `init`, `inputs` and `outputs` only                                                                                           | P2 (`init` is 2127's) |
| A typed error from a step drops that step's writes; the next message is handled from the values before it                                                                         | E1                    |
| A typed error is reported through Effect's `ErrorReporter`; no `Errors` service of our own exists, and no stream of one process's typed errors is exported                        | E1, T10, P2           |
| A defect ends the process and fails the stream with the defect's cause                                                                                                            | E2, E3                |
| Ending the input stream ends the process after its last step; interrupting the fiber ends it at once; `Effect.timeout` around the run is the time limit; no stop call is exported | G1, G2, G3, P2        |
| A step's span records its typed error or defect                                                                                                                                   | S2                    |
| The ticket's comment: what a self-interrupted step means, with a law                                                                                                              | E3, D1                |

## What later tickets need from this

- **2136 (exit reasons):** inside one place, the lean is that an input that ends is `normal`, an interrupted fiber is
  `killed`, a time limit is `killed`, and a defect, a self-interrupt included, is `defect`, its class `Error`. That
  mapping is 2136's to decide; this ticket fixes only what the stream ends with.
- **2134 (`Tool.fail`):** slow work that fails answers through a tool, and a tool's listed error is a typed error of
  the step, so it takes E1's path with no change here.
- **2129 (recovery):** a step cut by a hard stop or a time limit saved nothing, so after a restart it runs again from
  the saved values, as decision 1825 says.

## Files

| File                                             | Owner | Product lines expected | What                                                                                                                                                                                 |
| ------------------------------------------------ | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| kalfa/program/src/internal/process.ts            | build | 25                     | the run loop reads and clears the kept failure, and `classify` sorts it (D2): report, end with the Cause, or D1's defect; its doc comment                                            |
| kalfa/program/src/internal/step.ts               | build | 3                      | the interrupt guard goes; `runStep`'s doc comment says every failure leaves as `StepFailed`                                                                                          |
| kalfa/program/src/Program.ts                     | build | 4                      | the run call's stream error is `E2`; the module comment says what a failed step does now                                                                                             |
| kalfa/program/src/index.ts                       | build | 2                      | the module comment: typed errors that keep a process going are in this slice                                                                                                         |
| kalfa/program/README.md                          | build | docs                   | "What a failed step does" rewritten (typed error, defect, self-interrupt, the reporter and its one-report-per-object rule); a new "How a process stops" section with the three stops |
| kalfa/program/GLOSSARY.md                        | build | docs                   | the Defect line: "A failure no type expects, a step that interrupts itself among them. It stops the process."                                                                        |
| .kalfa/decisions/0005-program-is-program-make.md | build | docs                   | reword only the `Program.errors` clause and "A typed error goes to `errors`", each with a pointer to decision 1825 and the answer on #1900                                           |
| kalfa/program/src/Program.test.ts                | tests | tests                  | E1, E2, E3; R1's typed-failure ending moved to E1                                                                                                                                    |
| kalfa/program/src/Stop.test.ts                   | tests | tests                  | G1, G2, G3, new                                                                                                                                                                      |
| kalfa/program/src/Spans.test.ts                  | tests | tests                  | S2                                                                                                                                                                                   |
| kalfa/program/src/Program.types.test.ts          | tests | tests                  | T10; T1's and T8's error lines                                                                                                                                                       |
| kalfa/program/src/Program.test-support.ts        | tests | tests                  | the new endings and run shapes in `draws`, `expected` going on after a failed step, the recording reporter, the waiting step                                                         |
| kalfa/program/src/Package.test.ts                | tests | tests                  | P2, unchanged; read for the criteria                                                                                                                                                 |

## Existing tools

- `classify` in `kalfa/program/src/internal/process.ts`, a new function in a file that exists: searched Effect
  4.1.3's `Cause` (`hasDies`, `hasFails`, `hasInterruptsOnly`, `squash`), `Effect.catch` and `Effect.orElseSucceed`
  (their rules give D2's order; neither returns the three-way answer the loop needs) and `ErrorReporter`
  (`report`, `make`, `layer`, `Effect.withErrorReporting`). It uses `ErrorReporter.report`; `withErrorReporting` is
  not used because it reports and still fails the Effect, which would end the stream.
- The stops: searched Effect's `Effect.timeout`, `Fiber.interrupt`, `Stream.mapEffect` and tea's `stop()`. No code is
  written for them: each is a law on what already exists.
- The test reporter: Effect's own `ErrorReporter.make` and `ErrorReporter.layer`, as the installed docs show; no
  reporter of our own.

## New names

- `classify`: a verb, internal to `internal/process.ts`, never exported. Not a domain word.
- The defect text `program <program>: a step interrupted itself`: a message, in the form of 2126's
  `program <program>: two states are named <state>`. Its class is `Error`, as that one's is, so no error class is
  coined.
- No new domain word. "Gentle stop", "hard stop" and "time limit" are the ticket's plain words for three uses of
  Effect, written in the README as sentences, not terms. The glossary's Defect line is sharpened, not renamed.

## Settings

No new setting. Which failures keep a process going is the owner's ruling on #1900, not a value a person would change.
tea's `disposeTimeoutMs` keeps its default (5000 ms), and it is not a setting: a hard stop interrupts every step at
once, so the limit binds only a step that cannot be interrupted, and `Effect.timeout` is how an app gives a run a
time limit. Which reporters hear typed errors is the app's own `ErrorReporter.layer`, Effect's setting already.

## What fact is lost if not recorded now

Nothing new. A typed error lives in what the reporters hear and on the step's span, and the owner accepted on #1900
that nobody can read one process's typed errors as a stream. The memory journal is lost at every restart by design.
The one fact worth keeping later is which step failed and why; the span carries the program name and the exit, and a
ledger journal (2140) can add a step record then without losing earlier entries, because a failed step saves nothing.

## Size

1. Typed errors that keep a process going, defects and self-interrupts that end it, and laws on the three stops: 34 lines.

About 34 product lines, beside docs and tests. I am 80% sure of the number: the run loop is small, and the part most
likely to grow is the stream's error type, if dropping `E` from the run call breaks inference that the probe of 2126
relied on. Steps: tests, build and review, plus one likely send-back of the tests, where the hard-stop and time-limit
laws on tea's own stop are the least sure part. Priced as 2126's plan priced its steps, a little lighter, at about $10
a step.

Estimate: 4 steps, $40

## Records

- `kalfa/program/README.md`: what a failed step does, and how a process stops.
- `kalfa/program/GLOSSARY.md`: the Defect line names a step that interrupts itself.
- `.kalfa/decisions/0005-program-is-program-make.md`: its `errors` clause reworded with pointers, as
  `.kalfa/kalfa.toml` says a changed choice is recorded; 1825 and the answer on #1900 already made the change.
- No new decision: D1 applies the glossary's Error and Defect lines and decision 0005's "only a defect stops it". The
  pull request body repeats D1 to D4.

## What this cannot tell us

- Nothing was run. tea keeping the machine live after a cell failure (D4), the order of the stream's teardown on a
  hard stop, and `TestClock` driving `Effect.timeout` with tea's cells forked from the run's context were read, not
  run.
- Whether an interrupt from outside can ever reach the run loop while it is still reading failures. The reading here
  says no, because the loop's own fiber is the one interrupted first. If a case is found, it would end as D1's defect
  instead of an interrupt, and law G2 turns red on it.
- Whether a supervisor should restart a process that interrupted itself. D1 makes it a defect, so a supervisor will;
  a program that interrupts itself on every start then runs out its restart policy, as any crash loop does.
- An empty Cause from a step takes D1's branch, with D1's message. No class reaches it; it needs a hand-made
  `Effect.failCause(Cause.empty)`.
- A step that fails twice with one shared error object is reported once, by Effect's dedupe in `ErrorReporter.make`.
  A reporter made by hand, without `make`, hears it twice.

## Open questions

None.

## Findings

- **Decision 0005 still says a program has a `Program.errors` pipe and "a typed error goes to `errors`".** Decision
  1825 replaced that shape and lists `init`, `inputs` and `outputs`, and the owner's answer on #1900 says there is no
  `errors` pipe. Proof: `.kalfa/decisions/0005-program-is-program-make.md`, line 3. This plan needs the reword, so it
  is in the files table; it is named here because it is a record outside the package.
- **tea drops an interrupt-only cell with no message and no report** (`settleCellExit` in tea 0.31.0's `dist`). That
  is tea's design for a stop, not a bug, but any host whose cell can interrupt itself sees the step vanish. This plan
  stops relying on it; no tea change is proposed.
