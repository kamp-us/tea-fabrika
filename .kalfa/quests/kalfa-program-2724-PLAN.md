# kalfa/program 2724: a defect beside a typed error makes that error a defect too

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2724. Found in the review of
https://github.com/kamp-us/tea-fabrika/pull/2716 (ticket https://github.com/kamp-us/tea-fabrika/issues/2128). Version: the
kalfa packages, `kalfa/program` only. Not today's frozen `packages/`, not `next/`.

## The call, already taken

The lane took it, 85% sure, by the owner's standing rule "make invalid states unrepresentable": when a step's `Cause` holds a
defect, each `Fail` in it becomes a `Die` that holds the same error value, and every reason stays, in order. "Keep it
untouched" is not planned. This plan does not reopen it.

Reading Effect 4.1.3 made the call safer than the ticket thought: it is Effect's own rule, not a departure from it (see "How
others do it"). The ticket, `Program.ts` and the README all say `Effect.orDie` leaves the same gap. On 4.1.3 it does not.

## What changes, in one paragraph

`classify` in `kalfa/program/src/internal/process.ts` ends the stream with `Effect.orDie(Effect.failCause(cause))` in its
defect branch, in place of `Effect.failCause(cause)`. On 4.1.3 that turns each `Fail` beside a `Die` into a `Die` with the
same value and the same annotations (stack and span), and leaves `Die` and `Interrupt` reasons as they are. `classify`'s
error type narrows from `unknown` to `never`, so the compiler refuses a branch that fails typed. The module doc, the README
section "What a failed step does" and the glossary's Defect line say the new rule. Law E2 changes from "untouched" to
"each Fail elected to a Die", and a new law E4 runs the ticket's own input through `Stream.mapError` and `Stream.tapError`.

## How others do it

- **Effect 4.1.3, the installed version** (`pnpm-lock.yaml:373`, `effect@4.1.3` with a local patch that touches only
  `TestConsole` and the arbitrary model, `patches/effect@4.1.3.patch`). Read in
  `node_modules/effect/src/internal/effect.ts`:
  - `causeElectDefects` (lines 177 to 191): "Defects take precedence over typed failures when causes are combined: if the
    cause contains a `Die`, every `Fail` becomes a `Die`." It builds `new Die(reason.error, reason.annotations)`, so value,
    annotations and reason order are kept. Only Effect's own `Done` signal stays typed.
  - `findRecoverableError` (lines 193 to 200) calls it whenever `hasDies`. `catch_` (line 2768) and so `Effect.orDie`
    (lines 3489 to 3491, `catch_(self, die)`) go through it. So `Effect.orDie` on `fail(Busy) + die("bad")` gives
    `die(Busy) + die("bad")`. Effect's own `Effect.all`, finalizer and scope code elect defects the same way (lines 1717,
    4075, 5242).
  - The gap the ticket found is real for the stream's two mapping tools: `Stream.mapError` goes through `Channel.mapError`
    (`src/Channel.ts:8040`) to `Effect.mapError`, which is `causeMap` (`effect.ts:271`): it maps every `Fail` and keeps
    defects, and its doc says "mapping does not convert errors to defects". `Stream.tapError` goes through
    `Channel.tapError` (`src/Channel.ts:6527`) to `Effect.tapError`, which is `tapCauseFilter(self, findError)`
    (`effect.ts:2885`): it fires on the first `Fail`, defect or not. Both see `Busy` today.
- **Erlang/OTP.** A process that crashes has one exit reason, and a linked process or supervisor sees only that. There is no
  typed error that rides along beside a crash: once it is a crash, everything in it is the crash. From memory of the OTP
  design principles, not read this session.
- **Elm.** A program has no runtime exceptions; a failure is a value in a `Msg`. The question cannot come up. From memory.

So the known way and the call agree: Effect's own recovery rule already does exactly this, and OTP has no typed error beside a
crash.

## Searched first

`rg -il` for `defect`, `orDie`, `electDefects` and "typed error.*defect" in `.kalfa/decisions`, `.kalfa/glossary`,
`.kalfa/patterns` and `.kalfa/runbooks`. Hits read:

- `.kalfa/decisions/0005-program-is-program-make.md`: a typed error is reported and the program keeps going; only a defect
  stops it. This change keeps that.
- `.kalfa/decisions/0007-otp-supervision-per-program.md`: "A stop fails the stream with the defect's cause, so a parent
  supervisor hears it." Still true: the stream fails with that cause, its Fails elected to Dies. A supervisor that reads
  `Cause.hasDies` or `Cause.defects` gets more, not less.
- `.kalfa/decisions/1825-a-programs-state-is-named-states-declared-once.md`: the clash is a defect. Not touched.
- `.kalfa/patterns/effect-errors-keep-their-cause.md` and `effect-swallowed-failures-leave-a-trace.md`: keep the cause,
  hide nothing. Electing keeps every reason and its value, so nothing is hidden.

No decision says "the stream's Cause is the step's Cause, untouched". That came from 2128's plan
(`.kalfa/quests/kalfa-program-2128-PLAN.md`, the E2 row), on the belief that `Effect.orDie` did the same.

## The shape

### `classify` (`kalfa/program/src/internal/process.ts`)

```ts
// A sketch of the one product change.
/**
 * What a failed step does to its process, by its `Cause`: a defect anywhere ends the stream, and each typed error beside it becomes a
 * defect too, with its value, its place and its annotations kept, by Effect's own rule (`Effect.orDie`), so the stream's error stays the
 * input's alone; else a typed error is reported to the app's `ErrorReporter` and nothing is shown, so the process goes on; else the step
 * interrupted itself, which no type expects, so it is a defect too.
 */
const classify = (
  program: string,
  cause: Cause.Cause<unknown>,
): Effect.Effect<ReadonlyArray<never>> => {
  if (Cause.hasDies(cause)) {
    return Effect.orDie(Effect.failCause(cause));
  }

  if (Cause.hasFails(cause)) {
    return ErrorReporter.report(cause).pipe(Effect.as([]));
  }

  return Effect.die(new Error(`program ${program}: a step interrupted itself`, { cause }));
};
```

The error type `never` is the point: `Effect.failCause(cause)` no longer compiles there. The run loop's own error type stays
`unknown` because `outputs()` still carries one; that is not this ticket.

**Call: `Effect.orDie`, not a hand-written map. 80% sure.** Why: it is Effect's own rule, so the program elects exactly as
`Effect.catch`, `Effect.all` and scopes do, annotations included, and it reads as one word a person who knows Effect knows.
Cost: the "Fail beside a Die becomes a Die" part is documented in Effect's internal comment, while the public `orDie` doc only
says "converts typed failures into defects". E2 and E4 hold it on every Effect bump. The other way, five lines with public
API only, is the fallback if a reviewer prefers it:

```ts
Cause.fromReasons(
  cause.reasons.map((reason) =>
    Cause.isFailReason(reason)
      ? Cause.makeDieReason(reason.error).annotate(Cause.reasonAnnotations(reason))
      : reason,
  ),
);
```

It must use `Cause.fromReasons`, never a fold with `Cause.combine`: `combine` drops equal reasons, so `fail(x) + die(x)`
would lose one.

### No new public type

`Program`'s run call already types the stream's error as the input's alone (law T10). This change makes the run keep that
promise at run time. No export changes.

## One value traced

The ticket's input: a program whose step yields
`Effect.failCause(Cause.combine(Cause.fail(new Busy({ id: 1 })), Cause.die("bad")))`, run on one message.

1. The step fails. `runStep` wraps its Cause in `StepFailed`; tea's `onError` gives it to the run, which keeps it in
   `failure`: reasons `[Fail(Busy 1), Die("bad")]`.
2. The run loop reads and clears `failure`, then calls `classify`.
3. `Cause.hasDies` is true. `Effect.orDie(Effect.failCause(cause))`: `catch_` asks `findRecoverableError`, which sees a
   `Die` and returns `causeElectDefects(cause)`: reasons `[Die(Busy 1), Die("bad")]`, the first holding the same `Busy`
   object, both with their annotations.
4. `Stream.mapEffect` fails with that Cause; the stream ends. Nothing is reported, nothing shown, nothing saved.
5. A `Stream.mapError(f)` after the run: `causeMap` finds no `Fail`, returns the Cause as is, `f` never runs. A
   `Stream.tapError(g)`: `findError` finds no `Fail`, `g` never runs. The exit's `Cause.hasFails` is false, and
   `Cause.defects` (or the reasons) are `[Busy 1, "bad"]`.

Today, step 3 returns the Cause untouched, and in step 5 both `f` and `g` get `Busy`.

## Generators

The laws draw from `draws` in `kalfa/program/src/Program.test-support.ts`. Classes this ticket uses:

- (m) a step that fails typed beside a defect in one Cause: the `failAndDie` ending, as today. It passes `hasDies` and
  reaches the new election.
- (n) **new**: a step whose one Cause holds a typed error, an interrupt and a defect: a `failInterruptAndDie` ending,
  `Cause.combine(Cause.combine(Cause.fail(refused), Cause.interrupt()), Cause.die(defectFor(id)))`. It passes `hasDies` and
  reaches the election with a reason that must pass through as it is.
- (d) a defect alone: the `die` and `throw` endings, as today. It reaches `hasDies` with no `Fail` to elect.
- (t) a typed error alone, and `failAndInterrupt`: E1's runs, as today. They never reach `hasDies` and must stay typed.

E4 does not draw: it is the ticket's own reproduction, fixed so the reader sees the bug's input in the law. E2 carries the
generated cover of the same rule.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Kind | Generator               | Plant                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Where                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| E2, changed: a defect ends the process, and a typed error beside it is a defect too. For each of `failAndDie`, `failInterruptAndDie`, `die` and `throw`, after a drawn prefix: the stream ends with the step's reasons in order, each `Fail` now a `Die` holding the same error (`["die refused <id>", "die defect <id>"]` for (m), `["die refused <id>", "interrupt", "die defect <id>"]` for (n), as today for (d)); `Cause.hasFails` of the exit is false; no output follows it, no later step runs, nothing of it is saved, the reporter hears nothing. 100 runs | test | Effect Arbitrary: draws | end with the Cause untouched: (m) and (n) red; drop the Fails instead of electing them: (m) and (n) red, one reason short; squash the Cause to one defect: (m) and (n) red; rebuild the Cause from Fails and Dies only: (n) red, the interrupt is gone; elect with `Cause.combine` folds: red when `refused` and the defect are equal, not drawn today, so (m) does not catch it, see "What this cannot tell us"; sort `Cause.hasFails` before `Cause.hasDies`: (m) red (2128's plant); report every failure the engine's sink hears: (d) red (2128's plant) | kalfa/program/src/Program.test.ts                             |
| E4, new: the ticket's input never reaches a stream error tool. A program whose step fails with `Cause.combine(Cause.fail(new Busy({ id: 1 })), Cause.die("bad"))`, run on a one-message stream, once under `Stream.mapError(f)` and once under `Stream.tapError(g)`: neither `f` nor `g` is ever called; the exit fails with two `Die` reasons in order, the first `toBe` the very `Busy` the step made, the second `"bad"`; `Cause.hasFails` is false; the reporter hears nothing. Fixed input, why above                                                           | test | none, fixed             | end with the Cause untouched: red, both callbacks get `Busy`; elect each Fail to a new `Error` wrapping it: red, the first defect is not the same `Busy`; elect only the first Fail: not caught here, (m) has one Fail too, see "What this cannot tell us"                                                                                                                                                                                                                                                                                                   | kalfa/program/src/Program.test.ts                             |
| E1, unchanged: a typed error alone is reported and the process goes on. 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | test | Effect Arbitrary: draws | run `Effect.orDie` on every failed step's Cause before `classify` sorts it: (t) red, a typed error ends the stream; plus 2128's plants                                                                                                                                                                                                                                                                                                                                                                                                                       | kalfa/program/src/Program.test.ts                             |
| C1, new: `classify` cannot fail typed. Its return type is `Effect.Effect<ReadonlyArray<never>>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | type | none, the compiler      | write `return Effect.failCause(cause)` in the defect branch: `tsc` red, `Cause<unknown>` does not fit `never`                                                                                                                                                                                                                                                                                                                                                                                                                                                | kalfa/program/src/internal/process.ts, checked by `typecheck` |
| T10, unchanged: the stream's error is the input's alone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | type | type                    | return `E \| E2` from the run call: red (2128's plant)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | kalfa/program/src/Program.types.test.ts                       |
| S2, unchanged: a step's span records the step's own Cause, before `classify`, so (m)'s span still holds the typed error                                                                                                                                                                                                                                                                                                                                                                                                                                              | test | Effect Arbitrary: draws | as 2128 wrote it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | kalfa/program/src/Spans.test.ts                               |

A type-only law for E4 is not possible: the type already says `never` (T10), and the bug is that the run breaks that
promise. Only a run can show a callback was not called.

Test support changes, for the laws writer:

- `Ending` gains `failInterruptAndDie`; `end` builds its Cause; `expected` ends with
  `{ kind: "failInterruptAndDie", id, defect }`.
- `reasons` writes a `Die` that holds a `Refused` as `die refused <id>`, the way it writes a `Fail` of one.
- `endedAs` for `failAndDie` (and the new kind): `!found.fails`, and the defects are the same `Refused` (by id) then the
  defect, in order. Today it asks for `found.fails`, which the change makes false.
- E4 needs a `Busy` tagged error (`Schema.TaggedError`, field `id`) and a one-state program in the test file or the
  support file. It runs under `execute`'s journal and reporter layers, or the same `recording()` and `hearing()` pair.

## Acceptance criteria and their laws

| Criterion                                                                                                                            | Laws    |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| A defect beside a typed error ends the stream with no `Fail` in its Cause, each typed error now a defect, every reason kept in order | E2, E4  |
| `Stream.mapError` and `Stream.tapError` on the stream never see a step's typed error, for the ticket's input                         | E4      |
| A typed error alone still reports and goes on                                                                                        | E1      |
| The code cannot end a stream with a step's typed error                                                                               | C1, T10 |
| `Program.ts`, the README and the glossary say the new rule, and no longer say `Effect.orDie` leaves the gap                          | review  |

## Files

| File                                      | Owner | Product lines expected | What                                                                                                                                                                                                                        |
| ----------------------------------------- | ----- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/program/src/internal/process.ts     | build | 3                      | `classify`'s defect branch is `Effect.orDie(Effect.failCause(cause))`, its error type `never`, its doc comment says the rule                                                                                                |
| kalfa/program/src/Program.ts              | build | docs, 4                | module doc, lines 8 to 11: a defect ends the stream, and a typed error beside it is a defect too, as `Effect.orDie` does; the stream's error is the input's alone, with no exception                                        |
| kalfa/program/README.md                   | build | docs, 5                | "What a failed step does", the defect bullet: the stream fails with the step's reasons, each typed error beside a defect turned into a defect with the same value, nothing reported; drop the `mapError`/`tapError` warning |
| kalfa/program/GLOSSARY.md                 | build | docs, 1                | Defect: add "A typed error beside a defect is a defect too."                                                                                                                                                                |
| kalfa/program/src/Program.test.ts         | tests | tests                  | E2 rewritten, E4 new, E2's comment block names the new plants                                                                                                                                                               |
| kalfa/program/src/Program.test-support.ts | tests | tests                  | the `failInterruptAndDie` ending, `reasons` for a `Die` of `Refused`, `endedAs` for the mixed kinds                                                                                                                         |

## New names

- `failInterruptAndDie`: a test ending only, for (n). No domain word is new. The glossary's Defect entry grows one sentence;
  its `_Avoid_` words (Crash, panic) stay.

## Size

1. One slice, lands whole: the laws (E2 rewritten, E4 new, the support changes), then `classify` and the three docs. About
   3 product lines, 13 lines of docs, 60 to 80 lines of tests. One agent hour.

Checks: `nice -n 15 pnpm exec vitest run kalfa/program/src/Program.test.ts kalfa/program/src/Spans.test.ts`, then
`nice -n 15 pnpm exec turbo run test typecheck --affected`, `pnpm format`, `pnpm lint`.

## What this cannot tell us

- **Annotations.** No law checks that an elected `Die` keeps its `Fail`'s stack and span annotations: the law never holds
  the step's original reason to compare with. `Effect.orDie` keeps them (`causeElectDefects`, `effect.ts:188`); the
  hand-written fallback must call `.annotate` to match.
- **Equal reasons.** No drawn run has a typed error equal to the defect beside it, so a build that folds with
  `Cause.combine` (which drops equal reasons) passes. `Effect.orDie` never folds.
- **Several Fails.** No drawn Cause holds two `Fail` reasons, so "elect only the first Fail" passes E2 and E4. A Cause with
  two typed errors from one step needs a step that runs work in parallel; adding that ending is cheap if the reviewer wants
  it.
- **Effect's `Done` signal.** `Effect.orDie` keeps a `Fail(Done)` typed. A step cannot reach that through the program's
  types, so it is not drawn.
- **Supervisors.** Decision 0007's supervisor is not built yet. Whatever it reads must read defects, since the stream now
  carries no `Fail` from a step.

## Findings

- The claim that `Effect.orDie` leaves a typed error beside a defect is wrong for the installed Effect 4.1.3. It appears in
  `kalfa/program/src/Program.ts:9-11`, `kalfa/program/README.md:76-78`, the ticket body and
  `.kalfa/quests/kalfa-program-2128-PLAN.md` (E2 row). Proof: `node_modules/effect/src/internal/effect.ts`, `orDie` at
  3489 is `catch_(self, die)`, `catch_` at 2768 filters with `findRecoverableError` (199), which elects every `Fail` to a
  `Die` when the Cause has a defect (184 to 191). The first two are rewritten by this ticket; the old plan file is a
  record and stays as it is.
- `Stream.mapError` and `Stream.tapError` in Effect 4.1.3 do not elect defects, while `Stream.catch` does
  (`Channel.ts:6406`, `findRecoverableError`). That is Effect's own split ("mapping does not convert errors to defects"),
  not a bug, so nothing to file upstream.

## Open questions

None for the owner. The one choice left, `Effect.orDie` over a hand-written map, is the build's: 80% sure, reasons above.
