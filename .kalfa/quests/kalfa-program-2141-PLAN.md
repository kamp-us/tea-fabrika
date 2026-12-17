Plancheck-Version: 3

# Plan: @kalfa/program, timers and the Timeout message (ticket 2141)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`. It is not today's frozen version and not `next/`.
The ticket is https://github.com/kamp-us/tea-fabrika/issues/2141. Its parent is the settled protocol,
https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900, and decision 0065 (processes follow OTP), which already rules the
timer's shape. The branch `umut/t2141-timers` stacks on 2136's branch `umut/t2136-process-registry`
(https://github.com/kamp-us/tea-fabrika/pull/3274, in the merge queue), with 2127 (init) and 2140 (the journal on the
ledger) merged. It lands as one pull request, after 2136.

```ts
import { Process, Program, State } from "@kalfa/program";
// The whole idea, as a sketch. Read against Effect 4.1.3 and tea 0.31.0 as installed; nothing was run.
import { Effect, Schema } from "effect";

const Nudge = Schema.TaggedStruct("nudge", { after: Schema.Number });
const Waiting = State.make("waiting", Schema.Array(Process.TimerRef), () => []);

const reminder = Program.make("reminder").pipe(
  // A timer in init: a point already past fires at once, as the first message.
  Program.init(() => Effect.asVoid(Process.startTimer("1 hour"))),
  // Process.Timeout is listed among the inputs, or the program cannot run (`Program.Listed<Timeout>` stays in R).
  Program.inputs(Schema.Union([Nudge, Process.Timeout]), (message) =>
    Effect.gen(function* () {
      if (message._tag === "nudge") {
        const ref = yield* Process.startTimer(message.after); // a length: millis, "5 minutes", or a Duration
        //    ^? Process.TimerRef, kept on the journal as the use's answer with its point, so a step run again gets both back
        yield* Waiting.update((refs) => [...refs, ref]);
        return;
      }
      // message: { _tag: "timeout", ref, at }: `at` is the point the timer was set for, never the time it fired.
      yield* Waiting.update((refs) => refs.filter((ref) => ref !== message.ref));
    }),
  ),
);
// Process.startTimer: (when: DateTime.DateTime | Duration.Input) => Effect<TimerRef, never, Program.Listed<Timeout>>
// Process.cancelTimer: (ref: TimerRef) => Effect<void, never, Program.Listed<Timeout>>
// Neither takes a name or a pid, the Process service has no form of either, and nothing outside a step or an init can run them.
```

## Doubts, at the top

These are the calls under 80%. The owner is away, so each is a lane call the lead can take or flip in the build brief.

1. **A process's input is pulled by one fiber per process into a queue of one, and a due timer wakes the life through
   that same queue (70%).** A timer must wake a process that is idle, waiting for its next message. Today a life pulls
   its input inline, one message per step (`runLife`'s `Stream.mapEffect`), so nothing can wake it. Three ways in: race
   the pull with a sleep, merge a timer stream into the input, or pump the input into a queue the life takes from.
   Racing interrupts the pull, which loses a message whenever the input does work per message (a `Stream.mapEffect`
   upstream is cut mid-message). `Stream.merge` pulls the input ahead into its own buffer, whose size is not ours, and
   a supervised life that dies drops what that buffer held, which breaks "a life that dies holds no message the next one
   cannot get" (`internal/supervise.ts`, `share`). The pump keeps the input's pull at the process level, beside the
   place, where `share` already is: it holds at most one message ahead, and a life's death drops nothing. The cost: every
   process, timers or not, now pulls one message ahead of its step. Every older law must stay green (T9 holds the
   rest); if one counts pulls, it is the build's sign this lean was wrong, and the fallback is to start the pump only
   once a process's Model holds a timer.

   **Built otherwise:** the eager pump broke older laws, so the build pulls only when the life asks: an inbox of one
   that reads one message per take, and a timer's wake goes through the same queue. The call is on [the ticket](https://github.com/kamp-us/tea-fabrika/issues/2141).

2. **In a step, `startTimer` is a saved use, a tool the core declares; in an init it is a plain write (75%).** The
   ticket says "a length becomes a point once, when the call is saved, so a step that runs again gets the same point".
   A step can hand the ref out before it dies (a tool's parameters, a send), and the tool's saved answer then holds the
   old ref; so in a step the ref and the point are the use's answer, on 2133's `use`, as 2136's calls are. An init has no
   uses: 2133 made every tool die in an init, and this plan keeps that rule for every other tool. An init's timer is
   minted at the call and kept only with the init's writes. An init cut before its end runs again and mints a new ref,
   but nothing outside could have seen the old one, since an init can use no tool. If 2137 lets an init send, that
   stops being true, and init needs a fixed use key (`init`); that is a hand-off below.
3. **"Timeout is among the inputs" is a type, a requirement no layer provides (65%).** `startTimer` and `cancelTimer`
   need `Program.Listed<Process.Timeout>`. `Program.inputs` removes `Listed<A>` from the program's requirements for
   every `A` its schema takes, and `Program.init` does the same when the inputs came first. A program that sets a timer
   and does not list `Process.Timeout` keeps the requirement, so its run call does not compile: the error names
   `Listed<Timeout>`. The other way is a runtime defect alone, which this plan keeps as the backstop for a caller from
   JavaScript. `Listed<A>` fits 2138's `monitor` and its `Down` message the same way, so it lives in `Program.ts`, not in
   the timer files.
4. **`startTimer(when: DateTime.DateTime | Duration.Input)` (70%).** One argument, as OTP's `erlang:start_timer/4`
   takes one time with an `{abs, true}` option; a `DateTime` is a point, anything else is a length, told apart by
   `DateTime.isDateTime`. A negative length, an infinite one or `NaN` is a defect at the call, as OTP's `badarg`; a point
   in the past is fine and fires at once. The other way is two calls, `startTimerAt` and `startTimerAfter`.
5. **A `Timeout` that arrives through the input stream, or through 2137's send, is a plain message (70%).** OTP lets
   anyone send `{timeout, Ref, Msg}`, and nothing marks a real one. A fake one touches no timer: the timer table changes
   only through a fire. A finding for 2137 below.

## What changes, in one paragraph

A process keeps its timers in its Model, beside its states and its tool answers, so they are saved with the state on
whichever journal the app picked. `Process.startTimer` takes a point or a length; in a step it is a use the core
declares, whose answer `{ ref, at }` is kept on the journal at once, and the timer itself joins the Model with the
step's writes, when the step ends well. `Process.cancelTimer` is a write too: the ref leaves the Model at the step's
end, and a ref that is not there changes nothing. Each life arms one sleep, on Effect's `Clock`, until the earliest
timer, and re-arms it after every step, as 1900's Durable Object runner sets one alarm to the earliest timer. When it
wakes, the life takes every due timer, earliest first, and runs each as one step on a `Process.Timeout { ref, at }`
message. The machine takes the timer out of the Model and starts that step in one fold, so a timeout arrives once,
even when its step is cut and runs again. A life that boots on a place whose timers fell due while the process was down
runs them first, before its first new message. A name started again opens a new journal key (2136), so it starts with
no timers; a supervised restart reopens the same key, so it keeps them. The step that handles a timeout links to the
span of the step that started it.

## How others do it

- **Erlang/OTP** (decision 0065 takes its words). `erlang:start_timer(Time, Dest, Msg, Options)` answers a `TimerRef`
  and later sends `{timeout, TimerRef, Msg}`; `{abs, true}` makes `Time` a point, else it is a length; a negative
  length is `badarg`. `erlang:cancel_timer(TimerRef)` answers the time left, or `false` when the timer already fired
  or never was, and never fails. Each call makes a new timer, so many may run at once; there is no repeating
  `start_timer` (`timer:send_interval` is a separate library). A timer belongs to the runtime and dies with the node.
  (From https://www.erlang.org/doc/apps/erts/erlang.html, read from memory, not re-read for this plan.) This plan
  takes the ref, the answer-less cancel, many timers and no repeat. It differs where 0065 rules: no target and no
  message of its own, the timeout carries the point, and the timer lives with the saved state, not the pid.
- **Elm.** A timer is a subscription the program derives from its Model (`Time.every`), or a one-shot
  `Process.sleep |> Task.perform`. The Model is the truth and the runtime arms what it says. This plan does the same at
  the host: the Model holds the timers and the life arms the earliest.
- **tea 0.31.0** (installed). The built-in `timer` Sub takes `{ ms, msg }`, a length from when the Sub opens, not a
  point, so a rehydrated machine would wait the whole length again. `@demlik/tea/agent`'s `deadline` Sub takes a point
  (`atMs`) but is experimental and backed by `setTimeout`, not Effect's `Clock`. Either Sub dispatches from its own
  fiber, outside the life's one-step-at-a-time loop, which owns `ended` and `settle` (`internal/process.ts`). So no Sub:
  the life arms its own sleep and the machine only folds. tea stays as it is.
- **Effect 4.1.3** (installed). `Clock.currentTimeMillis`, `DateTime.now` and `Effect.sleep` all read the `Clock`, and
  `@effect/vitest`'s `it.effect` runs on `TestClock`, so a law moves time with `TestClock.adjust` and never waits.
  `FiberHandle` (`effect/FiberHandle`) runs one fiber at a time and interrupts the old one on `run`: the life's one sleep.
  `Queue.bounded(1)` with `Queue.end` and `Queue.failCause` is the pump. `Tracer.externalSpan({ traceId, spanId })`
  rebuilds a span from saved ids for a link. Effect's own durable timer, `effect/workflow/DurableClock`, saves a
  workflow's sleep through its `WorkflowEngine`; it is a sleep inside one workflow run, not a message to a process,
  so it is cited, not used.
- **Temporal.** A workflow's timer is a `TimerStarted` event in its history and fires once as `TimerFired`; a replay
  reads the same timer back, and a canceled one writes `TimerCanceled`. This plan's saved use and `fired` record are
  the same idea on tea's log. (From memory.)
- **Our base.** 1900 rules the Durable Object runner: no in-memory timer, one alarm at the earliest timer, and a wake
  runs what is due. That runner is a later ticket; this plan keeps the Model's timer list readable for it, and decision
  0065's `kalfa program ps` "shows each process's next timeout, read from its journal".

## Searched first

- `rg -il "timer"`, `"timeout"`, `"alarm"`, `"Clock"` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`,
  `.kalfa/runbooks`. Read: decision 0065 (the timer's whole shape: own process only, ref and time, lives with the saved
  state, no repeat, late once), 0007 (no timer restarts), `GLOSSARY-MAP.md` ("when work starts on a timer is
  Program's"), the patterns `effect-state-and-time.md` (time from `Clock`, a repeat is a `Schedule`) and
  `durable-objects-sleep.md`. The Program glossary already has **Timer** and **Timeout**.
- Tickets: 2136's calls (journal key `<name>#<id>`, Process calls are step-only tools) and its plan; 2140's calls;
  1765 and 1900's last comments; 2138's comment on how a system message enters a process (`Down`, `Exit`, and here
  `Timeout`, each listed among the inputs).

## The shape

### Public: three statics and two schemas on `Process`, one type on `Program`

```ts
// Sketch. kalfa/program/src/internal/timers.ts holds the code; Process.ts only points at it, so the diff there stays small.

/** A timer's ref: a random UUID, a Ledger entry id's shape. */
export const TimerRef = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u))
  .pipe(Schema.brand("@kalfa/program/TimerRef"));

/** The message a timer sends: its ref and the point it was set for. */
export const Timeout = Schema.TaggedStruct("timeout", { ref: TimerRef, at: Schema.DateTimeUtc });

// On the Process class, beside startChild and the rest:
static readonly TimerRef = TimerRef;
static readonly Timeout = Timeout;
/** Sets a timer on the step's own process. A point, or a length from now; answers the new timer's ref. */
static readonly startTimer: (when: DateTime.DateTime | Duration.Input)
  => Effect.Effect<TimerRef, never, Program.Listed<typeof Timeout.Type>>;
/** Ends one of the process's own timers. A ref that already fired, was canceled, or never was changes nothing. */
static readonly cancelTimer: (ref: TimerRef)
  => Effect.Effect<void, never, Program.Listed<typeof Timeout.Type>>;
```

```ts
// Sketch. kalfa/program/src/Program.ts: a requirement no layer provides, removed by listing its message among the inputs.
declare const ListedTypeId: unique symbol;
/** What a call needs when its answer comes back as a message `A`: that `A` is among the program's inputs. */
export interface Listed<out A> {
  readonly [ListedTypeId]: Types.Covariant<A>;
}

// inputs: R | StepServices<R1> becomes Exclude<R | StepServices<R1>, Listed<M["Type"]>>
// init:   R | R1               becomes Exclude<R | R1, Listed<In>>   (In is `never` when inputs come later: nothing removed)
// Exclude removes Listed<Timeout> when Timeout extends M["Type"], since Listed is covariant; Listed<Down> (2138) stays.
```

### Inside the package

```ts
// Sketch. internal/machine.ts: the Model gains the timers; the key is optional, so a log written before this reads as none.
const Link = Schema.Struct({ traceId: Schema.String, spanId: Schema.String });
const Timer = Schema.Struct({
  ref: TimerRef,
  at: Schema.Finite /* epoch millis, by the app's Clock */,
  link: Schema.optionalKey(Link),
});
const Model = Schema.Struct({ states, answers, timers: Schema.optionalKey(Schema.Array(Timer)) }); // in start order

// What a step or an init ended with: its writes, and what it did to the timers, net of itself.
const Ended = Schema.Struct({
  writes: States,
  timers: Schema.optionalKey(
    Schema.Struct({
      started: Schema.Array(Timer), // started in this body and not canceled in it
      canceled: Schema.Array(TimerRef), // refs to take out of the Model; one that is not there changes nothing
    }),
  ),
});

// A due timer, handed to the machine by the life: its ref, the Timeout in its JSON form, and the step's delivery id.
const Fired = Schema.TaggedStruct("fired", { ref: TimerRef, message: Schema.Json, id: Id });

// update.fired: the ref in the Model → take it out and start one step, in one fold, so a cut step runs again but the
//   timer never fires twice; the ref not there → [model, []] (the life checks first, so this is a guard, not a path).
// update.step_ok / init_ok: states as today; timers = model.timers minus canceled, plus started, in that order.
// update.step_err: as today; the step's timers are dropped with its writes.
// The Step work gains `link: Schema.optionalKey(Link)`, so a timeout's step run again still links to its starter.
```

```ts
// Sketch. internal/step.ts: StepBuffer keeps the body's timer calls beside its writes.
class StepBuffer {
  // ...as today, plus:
  readonly started: Array<Timer> = []; // a start appends
  readonly canceled = new Set<TimerRef>(); // a cancel of a ref started in this body removes it from `started` instead
  span: Link | undefined; // the step's or the init's own span, read once when the body begins
  encoded(): Effect<Ended>; // writes as today, plus `timers` when either list is non-empty
}
// runStep takes `links` for its span; the life passes the timer's link when the step is a timeout's.
```

```ts
// Sketch. internal/timers.ts
const startTimer = (when) => Effect.contextWith((context) => {
  const buffer = bufferIn(context);                       // none: a defect, "a timer was set outside a step or an init"
  const minted = mintTimer(when);                          // Clock now; { ref: random UUID, at } ; bad length: a defect
  const answer = usesIn(context) === undefined
    ? minted.pipe(Effect.withSpan("program.startTimer"))   // an init: no saved answer (doubt 2)
    : use(startDeclared, paramsOf(when));                  // a step: tool `program.startTimer`, answer { ref, at } kept
  return answer.pipe(Effect.tap((timer) => buffer.start(timer)), Effect.map((timer) => timer.ref));
});
// paramsOf: { _tag: "after", millis } or { _tag: "at", at }: what the use saves as its parameters, for a reader.
// The ref is minted from the platform's crypto, as `mintPid` is, so it never takes the random bytes a law hands to delivery ids.

const cancelTimer = (ref) => buffer.cancel(ref), in a `program.cancelTimer` span. No use: it has no answer and does nothing outside.

/** Due timers, earliest first, ties in start order. */
const due = (model: Model, now: number): ReadonlyArray<Timer>;
/** The earliest timer's point, if any. */
const earliest = (model: Model): Option<number>;
```

```ts
// Sketch. internal/inbox.ts (new; `share` moves here from supervise.ts and grows).
type Event = { readonly _tag: "message"; readonly value: unknown } | { readonly _tag: "wake" };
interface Inbox {
  readonly events: Queue.Dequeue<Event, unknown>; // what a life takes from, one at a time
  readonly wake: Effect<void>; // a due timer's nudge; harmless when nothing is due
  readonly failed: () => boolean; // the input failed on its own: restart nothing (as `share` says today)
}
// pump(input): Queue.bounded(1); one fiber in the process's scope runs the input into it, then Queue.end, or
// Queue.failCause with the input's own failure. runProcess and runSupervised each make one Inbox per process.
```

Built otherwise: the inbox pulls one message only when the life asks for one (`internal/inbox.ts`), not ahead. See [the ticket](https://github.com/kamp-us/tea-fabrika/issues/2141).

```ts
// Sketch. internal/process.ts, runLife's loop, in order.
// 1. boot as today; a recovered step settles first (`again`).
// 2. ready, then `fireDue`: every timer with at <= now, earliest first, each one step, then arm.
// 3. take an Event: a message → one step as today, then fireDue; a wake → fireDue. Then arm again.
//    fireDue checks `live.getState().timers` right before each dispatch; only this loop dispatches, so nothing races it.
// arm: FiberHandle.run(sleeper, Effect.sleep(max(0, at - now)) then inbox.wake) for the earliest timer, or clear it.
// One timeout step: messages.save(Timeout.make({ ref, at: DateTime.fromEpochMillis(at) })) through the program's own
//   input codec (a program that does not take a Timeout dies here, the backstop of doubt 3), delivery id `timer:<ref>`,
//   metadata {}, then dispatch Fired and settle as any step.
```

- **A typed error drops the step's timers, as it drops its writes (85%).** The glossary's **Step**: what a step writes is
  kept together when it ends well and dropped when it fails, and **Timer** says a timer "is saved with the process's
  state". A use's saved answer stays on the log either way, as every tool's does, so a step run again still reads it.
- **A timeout step's delivery id is `timer:<ref>` (80%).** It is unique among the process's messages, since a ref is a
  UUID, it fits the delivery id's pattern, and a reader of the journal sees which timer it was. Its tool keys follow
  from it as any step's do.
- **Ties fire in start order (80%).** The Model keeps timers as a list in start order; `due` sorts by `at` and keeps
  that order among equals, so the order is the same on every journal and every boot.
- **"Never early" is checked twice (85%).** The sleep is until the point by the `Clock`, and `fireDue` reads the `Clock`
  again before it fires; a wake that came early fires nothing and re-arms.
- **The pump holds one message, at most (doubt 1).** `Queue.bounded(1)`: the pump's offer waits until the life took
  the last one, so the input runs at most one message ahead of the step, and the queue lives as long as the process,
  not the life. Built otherwise: the inbox pulls only on a take, so no message is read while a step runs; see [the ticket](https://github.com/kamp-us/tea-fabrika/issues/2141).
- **Process.ts grows only by four static lines (90%).** 2137, 2138 and 2139 also add to `Process`; the code sits in the
  new `internal/timers.ts`, so a merge there is four lines.

## One value traced

1. A raw run of `reminder` on `Journal.layerMemory` boots. Its init calls `Process.startTimer("1 hour")` at `TestClock`
   time 0. There are no uses in an init, so the call mints `{ ref: R1, at: 3_600_000 }` in a `program.startTimer` span
   and the buffer keeps it, with the `program.init` span's ids as its link. The init ends well: `init_ok` folds
   `timers: { started: [R1 at 3_600_000], canceled: [] }`, and the Model's timers are `[R1]`.
2. The life is ready. `fireDue` finds nothing due at 0. `arm` sleeps until 3_600_000.
3. A message `nudge { after: 60_000 }` arrives through the pump. Its step, delivery `D1`, calls `startTimer(60_000)`:
   use 1, tool `program.startTimer`, key `tool-1:D1`. No saved answer, so `execute` reads the `Clock` (0), mints `R2`,
   and answers `{ ref: R2, at: 60_000 }`, kept on the log at once. The buffer adds `R2`, linked to `D1`'s step span.
4. The step dies before it ends. A supervised process restarts on the same place: the step runs again first. Use 1
   finds its saved answer `{ R2, 60_000 }` and `execute` does not run, so the point stays 60_000 although the `Clock`
   moved. The step ends well: the Model's timers are `[R1, R2]`. `arm` now sleeps until 60_000.
5. `TestClock.adjust("59999 millis")`: nothing. One more millisecond: the sleep ends and offers a `wake`. The loop
   takes it; `fireDue` finds `R2`; it saves `timeout { ref: R2, at: 1970-01-01T00:01:00.000Z }` through the program's
   codec and dispatches `fired { ref: R2, id: "timer:R2" }`. The machine takes `R2` out and starts the step in one fold.
   The step's span links to `D1`'s span. The step ends well; `arm` sleeps until 3_600_000.
6. The input ends: the process stops, with `R1` still in its Model. The app runs it again on the same place, at
   `TestClock` time 7_200_000. Boot reads the Model; `fireDue` finds `R1` due, late, and runs its timeout step as the first
   step of the new life, before any new message, linked to the first life's `program.init` span. `R1` is gone: no
   second timeout, whatever happens next.

## Generators

- **(a) good whens:** lengths of 0, 1 ms, and drawn from 1 ms to 2 days, each in one drawn form (a number of millis, a
  `"<n> millis"` string, a `{ seconds }` object, a `Duration`); points drawn from 2 days before now to 2 days after,
  plus exactly now, each a `DateTime.Utc` or a zoned `DateTime`.
- **(b) bad whens:** each a `Duration.Input`, so it passes the type and reaches the length check: `-1`, `"-5 millis"`,
  `"Infinity"`, `Duration.infinity`, `NaN`.
- **(c) timer scripts:** 1 to 8 steps, each with 0 to 3 timer calls and one end: ends well, or fails typed. A call is a
  start with an (a) when, or a cancel of: a live ref, a ref started earlier in the same step, a ref that already
  fired, a ref canceled before, or a drawn ref nothing started. Between steps the clock moves a drawn 0 ms to 2 days.
  Run against a plain model: a list of `{ ref, at }` in start order, with no Effect in it.
- **(d) cuts:** the process stops (the input ends, or the fiber is interrupted) with a timer pending, then the clock
  moves past it while down; a step dies after its `startTimer` use was kept and before it ends; a timeout's own step
  dies before it ends; an init dies after its `startTimer` call.
- **(e) ties:** 2 to 5 timers at one `at`, started across 1 to 3 steps in a drawn order.
- **(f) journals:** the memory journal, and the journal on the ledger on `@kalfa/ledger/memory`.
- **(g) process kinds:** a raw run call; a child of `Process.layerMemory` ended and started again under its name; a
  supervised child whose step dies and is restarted.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                            | Kind                                    | Inputs                        | Plant (product code made wrong, and what turns red)                                                                                                                                                   | File                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| T1, a start answers a ref, and its point is fixed once: for every (a) when, `at` is the call's `Clock` time plus the length, or the point given; for every (d) cut after the use was kept, the step run again gets the same ref and the same `at`, though the clock moved                                                                                                      | test, 100 runs                          | (a), (d)                      | mint the ref or read the `Clock` in the buffer on each run, not in the use: red at the cut; add the length to the step's start time: red when the law moves the clock inside the step before the call | kalfa/program/src/Timer.test.ts                                                 |
| T2, never early, and it carries the point: for every (a) future when, at `at - 1 ms` no `Timeout` has come, and at `at` exactly one has, with `at` equal to the point and `ref` equal to the answer                                                                                                                                                                            | test, 100 runs                          | (a)                           | sleep one millisecond short: red; put the fire time in `at`: red on every drawn run that fires late; skip `fireDue`'s second `Clock` read and wake the sleeper early from a test hook: red            | kalfa/program/src/Timer.test.ts                                                 |
| T3, late, once, on every journal: a process stopped with a timer pending, the clock moved past it, and started again on the same place, runs that timeout as its first step, before its first new message; a timeout step cut and run again handles the same timeout, and no second one comes                                                                                  | test, in the suite every journal passes | (d), (f)                      | do not arm at boot: red, nothing fires; take the timer out of the Model at the step's end, not at the fire: red, the cut timeout fires twice; fire after the first new message: red                   | kalfa/program/src/laws/journal.ts, kalfa/program/src/laws/timers.ts             |
| T4, many timers, none replaced, none repeated: for every (c) script and every (e) tie, the timeouts that come equal the model's, in order of `at` then start order, each ref at most once                                                                                                                                                                                      | test, 100 runs                          | (c), (e)                      | key the Model's timers by `at`: red on (e); keep one timer per process: red; sort ties by ref: red on (e); put a fired timer back: red                                                                | kalfa/program/src/Timer.test.ts                                                 |
| T5, cancel does nothing to what is not there: for every (c) cancel of a fired, canceled or never-started ref, the step ends well, its writes are kept, and every other timer still fires; a cancel of a live ref, or of one started in the same step, means it never fires and leaves nothing in the Model                                                                     | test, 100 runs                          | (c)                           | fail `cancelTimer` on an unknown ref: red; cancel every timer: red; keep a same-step start in `started` after its cancel: red                                                                         | kalfa/program/src/Timer.test.ts                                                 |
| T6, a timer in init: an init's timer whose point is past fires as the first message, before any input message; a future one fires on time; for every (d) init cut after its call, the init runs again and the Model holds one timer, not two                                                                                                                                   | test, 50 runs                           | (a), (d)                      | arm only after the first input message: red; fold an init's `started` twice on a re-run: red; give init the step's tool path, so `use` dies: red                                                      | kalfa/program/src/Timer.test.ts                                                 |
| T7, a start from init has none, a recovery keeps them: for every (g) kind on every (f) journal, a name ended with a timer pending and started again gets no timeout even once the clock is past it; a supervised child restarted after its step died gets its pending timeout on time                                                                                          | test, 30 runs per journal               | (f), (g)                      | keep timers in the registry by process name: red on the started-again line; drop the Model's timers when a life dies: red on the restart line                                                         | kalfa/program/src/Timer.test.ts, kalfa/program/src/JournalLedger.timers.test.ts |
| T8, a typed error drops the step's timers: a step that starts a timer, then fails typed, leaves no timer, and a cancel in such a step leaves its timer live                                                                                                                                                                                                                    | test, 50 runs                           | (c)                           | fold the timers on `step_err`: red                                                                                                                                                                    | kalfa/program/src/Timer.test.ts                                                 |
| T9, no message is lost to a timer: for every (g) supervised child whose timeout step dies with messages waiting, every message is one step, once, in order; and the input never runs more than one message ahead of the step                                                                                                                                                   | test, 50 runs                           | (d), (g)                      | merge a timer stream into the life's input with `Stream.merge`: red, a message is lost at the death; race the pull with the sleep: red on the counting input; an unbounded queue: red on "one ahead"  | kalfa/program/src/Timer.test.ts                                                 |
| T10, types: `startTimer` and `cancelTimer` need `Listed<Timeout>`, which a program loses by listing `Process.Timeout` among its inputs, with `init` before or after `inputs`; one that sets a timer and does not list it has a run call that does not compile; the `Process` service has no timer method; neither call takes a name or a pid; an outputs body cannot call them | type                                    | none: types                   | drop the `Exclude` in `inputs`: red; drop it in `init`: red on init-after-inputs; add a `name` parameter: red                                                                                         | kalfa/program/src/Timer.types.test.ts                                           |
| T11, the checks at run time: for every (b) when, the call is a defect that says the length must be finite and not negative, and nothing is kept; a call outside a step or an init dies with `a timer was set outside a step or an init`; a program built from JavaScript that does not take a `Timeout` dies at the fire, with the program's name                              | test, 50 runs                           | (b)                           | clamp a negative length to 0: red; let `Infinity` through: red, the Model holds a non-JSON number                                                                                                     | kalfa/program/src/Timer.test.ts                                                 |
| S4, spans: each start is one `program.startTimer` span and each cancel one `program.cancelTimer` span; a timeout step's `program.step` span links to the span of the step or the init that started the timer, by trace id and span id, also after a restart and on the ledger                                                                                                  | test                                    | (d), (f)                      | link to the use's span, not the step's: red; drop `link` from the Model: red after the restart                                                                                                        | kalfa/program/src/Timer.test.ts                                                 |
| P5, the root entry exports `Process.startTimer`, `Process.cancelTimer`, `Process.Timeout`, `Process.TimerRef` and the `Program.Listed` type, and no other entry point exports any timer                                                                                                                                                                                        | test                                    | none: the package's own files | export the timer code from `./memory`: red                                                                                                                                                            | kalfa/program/src/Package.test.ts                                               |
| Every older law, unchanged in meaning: the pump and the new Model key change nothing a law of 2126 to 2140 sees                                                                                                                                                                                                                                                                | test                                    | as before                     | as before                                                                                                                                                                                             | kalfa/program/src/*.test.ts                                                     |

T4's model and T9's counting input are plain values in `Timer.test-support.ts`, with no Effect in the model.

No host-only law: every law runs on the memory journal, or the journal on `@kalfa/ledger/memory`, and Effect's
`TestClock`. Nothing needs a real clock, a process or a signal.

## Acceptance criteria and their laws

| Criterion                                                                                                                        | Laws     |
| -------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `startTimer` answers a ref; a length becomes a point once, when the call is saved, so a step that runs again gets the same point | T1       |
| The timeout always carries the point as `at`, and never comes early; a test moves time with `TestClock`                          | T2       |
| A timeout that fell due while the process was down arrives once, late, at the next start                                         | T3       |
| A new timer never replaces an old one; a process may hold many; there is no repeating timer                                      | T4       |
| Canceling a ref that already fired, or never existed, does nothing                                                               | T5       |
| `init` may start a timer; a time already past fires right away, as the next message                                              | T6       |
| A restart that begins from init has no timers; a recovery on the same journal keeps them, on both journals                       | T7, T3   |
| No call sets a timer on another process, and code outside a program has no form of it                                            | T10, T11 |
| The step that handles a timeout links to the span of the step that started the timer                                             | S4       |

## What later tickets need from this

- **The Durable Object runner (`@kalfa/program/cloudflare`, 1900):** the Model's `timers`, in start order, are what it
  reads to set its one alarm; `fired` is the message a wake dispatches for each due timer. No in-memory sleep there.
- **`kalfa program ps` (decision 0065):** a process's next timeout is `earliest(model)`, read from its journal.
- **2137 (send):** if a send in `init` becomes allowed, give init a fixed use key so its timer's ref is saved (doubt 2);
  and decide whether a send may carry a `Timeout` (Findings 1).
- **2138 (monitors):** `Program.Listed<Down>` on `monitor` fits as it is; the inbox's `Event` takes a third case if a
  `Down` comes from inside the process rather than its mailbox.

## Files

| File                                                                        | Change     | Product lines expected | What                                                                                                                                                       |
| --------------------------------------------------------------------------- | ---------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/program/src/internal/timers.ts                                        | build, new | 120                    | `TimerRef`, `Timeout`, the timer entry, `startTimer` and `cancelTimer` (the use and the init path), the length check, `due`, `earliest`, the sleeper's arm |
| kalfa/program/src/internal/inbox.ts                                         | build, new | 45                     | the pump: one queue of one per process, `wake`, `failed`; `share` moves here                                                                               |
| kalfa/program/src/internal/machine.ts                                       | build      | 45                     | `timers` on the Model, `Ended`, `fired`, the folds, `link` on the step's work                                                                              |
| kalfa/program/src/internal/step.ts                                          | build      | 35                     | the buffer's `started`, `canceled` and `span`, `encoded`, `links` on the step's span                                                                       |
| kalfa/program/src/internal/process.ts                                       | build      | 60                     | the loop on the inbox, `fireDue`, `arm`, a timeout's step and its link                                                                                     |
| kalfa/program/src/internal/supervise.ts                                     | build      | 10                     | uses the inbox in place of `share` (about 30 lines leave)                                                                                                  |
| kalfa/program/src/Process.ts                                                | build      | 10                     | four statics and their docs                                                                                                                                |
| kalfa/program/src/Program.ts                                                | build      | 15                     | `Listed`, and the `Exclude` in `inputs` and `init`                                                                                                         |
| kalfa/program/src/index.ts                                                  | build      | 2                      | docs name the timer calls                                                                                                                                  |
| kalfa/program/src/Timer.test.ts, Timer.test-support.ts, Timer.types.test.ts | laws, new  | none                   | T1, T2, T4 to T11, S4                                                                                                                                      |
| kalfa/program/src/laws/timers.ts, laws/journal.ts                           | laws       | none                   | T3 in the suite every journal passes                                                                                                                       |
| kalfa/program/src/JournalLedger.timers.test.ts                              | laws, new  | none                   | T7 on the journal on the ledger                                                                                                                            |
| kalfa/program/src/Package.test.ts                                           | laws       | none                   | P5                                                                                                                                                         |
| kalfa/program/README.md                                                     | docs       | none                   | a "Timers" section: start, cancel, the Timeout, listing it, init, down and up                                                                              |
| kalfa/program/GLOSSARY.md                                                   | docs       | none                   | the words below                                                                                                                                            |
| .changeset/kalfa-program-timers.md                                          | docs       | none                   | one line                                                                                                                                                   |

About 340 product lines.

## Existing tools

Effect's `Clock`, `DateTime`, `Duration`, `Effect.sleep`, `FiberHandle`, `Queue.bounded`, `Tracer.externalSpan` and
`TestClock`; 2133's `use` for the step's start; `mintPid`'s way of minting a UUID for the ref; the machine's folds and
tea's log for the rest. Nothing new from npm, and nothing new in tea.

## New words

For `kalfa/program/GLOSSARY.md`; **Timer** and **Timeout** are there already and stay.

- **Timer ref**: The id a timer start answers. The timeout carries it, and a cancel names it. It is unique among a
  process's timers and means nothing to any other process. _Avoid_: Timer id, handle, token.
- **Due**: A timer is due once the app's clock has reached its time. A due timer fires as the process's next step, or
  at the next start when the process is down. _Avoid_: Expired, elapsed, ripe.

## Settings

None. A timer's time is the program's own value; the pump's one message ahead is how the run is built, not a limit
anyone tunes.

## What fact is lost if not recorded now

A timer's link to the span that started it exists only at the start; the Model keeps its trace and span ids, so a
timeout after a restart, or on another day, still links back. The point is saved at the start too, never recomputed.

## Size

About 340 product lines; 2136's was about 615. The slices, each landing whole on the branch as one commit:

1. Timers in the Model and the step: `TimerRef`, `Timeout`, `Listed`, `startTimer` and `cancelTimer` (the use and the
   init path), the buffer, the machine's folds, a typed error dropping them (T1, T5's Model half, T8, T10, T11, P5,
   and every older law green).
2. Firing: the inbox pump, `fireDue`, `arm`, `fired`, a timeout's step and its link (T2, T3, T4, T5, T6, T9, S4).
3. Processes and the ledger: the laws on `Process.layerMemory` and on the journal on the ledger (T7, S4 after a
   restart); product lines here only if a law finds a gap.

## What this cannot tell us

- Nothing was run or type-checked. That `Exclude<R, Listed<M["Type"]>>` removes `Listed<Timeout>` from a union of
  requirements, with `Listed` covariant, is read from TypeScript's rules, not tried; if it does not, doubt 3 falls back
  to the runtime defect alone.
- OTP's and Temporal's behavior is from memory of their docs, not re-read for this plan.
- Whether an older law counts pulls of its input (doubt 1). A search for "pull" in the laws finds none, but a law can
  count pulls without the word.
- A timer on a process whose place another app opened too (a takeover, 2142) fires in whichever copy owns the journal;
  the older copy's fire is refused as stale with its save. Not tested here.
- The Durable Object runner is a later ticket; this plan only keeps the Model readable for it.

## Open questions

None for the owner: nothing here is seen by a person, runs on the owner's Mac or spends money. The five doubts at the
top are lane calls for the lead's build brief.

1. Pump input into a queue of one per process? Lean yes, 70%.
2. Step start = saved use; init start = plain write? Lean yes, 75%.
3. `Listed<Timeout>` type gate on the calls? Lean yes, 65%.
4. One `startTimer(DateTime | Duration.Input)`, negative length a defect? Lean yes, 70%.
5. A sent or streamed `Timeout` is a plain message? Lean yes, 70%.

## Findings

1. **Any sender can hand a process a `Timeout`.** A `Timeout` is a plain value of the program's input schema, so the
   input stream, and 2137's `Process.send` once it lands, can deliver one with any ref. It changes no timer (the
   Model changes only through a fire), but a program that trusts the ref may act on a fake one. OTP has the same gap.
   2137 decides whether a send may carry a message the core itself makes (`Timeout`, and 2138's `Down`, 2139's
   `Exit`). Proof: `kalfa/program/src/internal/process.ts` (`arrive` takes any value of the input schema), and
   https://github.com/kamp-us/tea-fabrika/issues/2137.
2. **The rule "a tool in an init dies" (2133) meets three tickets.** 2137's send in `init`, this ticket's timer in
   `init`, and any later in-init call. This plan works around it for timers alone (doubt 2); a fixed `init` use key
   would serve all three. Proof: `kalfa/program/src/internal/tool.ts` (`use`) and `internal/step.ts` (`stepContext`
   gives an init no uses).
