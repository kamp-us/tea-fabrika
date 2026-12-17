# Plan: @kalfa/program, supervise with a restart Schedule, and the Supervisor's records (ticket 2135)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`. It is not today's frozen version and not `next/`. The
ticket is https://github.com/kamp-us/tea-fabrika/issues/2135. Its parent is the settled protocol,
https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900. Supervision is ruled by decision 0007 (`otp-supervision-per-program`)
and decision 1811 (`program-processes-follow-otp`). It is step 1 of the build order in
https://github.com/kamp-us/tea-fabrika/issues/3189#issuecomment-7404166848. It builds on 2127 (Init,
https://github.com/kamp-us/tea-fabrika/pull/3230) and 2128 (typed errors and defects), both merged, and on 2129's `runLife`
(https://github.com/kamp-us/tea-fabrika/pull/3246, open). It lands as one pull request.

```ts
import { Journal, Program, Supervisor } from "@kalfa/program";
import { SupervisorMemory } from "@kalfa/program/memory";
// The whole idea. A sketch: nothing was type-checked.
import { Effect, Schedule, Stream } from "effect";

const supervised = counter.pipe(
  Program.supervise({
    restart: Schedule.spaced("1 second").pipe(Schedule.both(Schedule.recurs(3))),
  }),
); // or Program.supervise(counter, { restart })

Stream.make(1, 2, 3).pipe(
  supervised({ start: 10 }),
  Stream.runCollect, // a defect restarts the process on the same journal place: the step that died runs again first
  Effect.provide(Journal.layerMemory),
  Effect.provide(SupervisorMemory.layer), // the Supervisor service, and the records a test reads
);
// When the Schedule ends: one `stop` record, and the stream fails with the last defect's Cause.
// A typed error, the input's own failure and a hard stop never restart anything.
```

## Doubts, at the top

1. **The Schedule resets once a restarted life gets past the step it recovered (75%).** `Stream.retry`, which decision
   0007 names as the shape, resets its Schedule "as soon as the first element passes through the stream again" (Effect
   4.1.3, `Stream.ts:10422`). OTP gets the same effect another way: it counts only restarts "in the last MaxT seconds".
   Without a reset, `Schedule.recurs(5)` stops a healthy long-lived process after its fifth defect in a month and leaves
   it waiting for a person. The other reading is "never reset: the Schedule counts the whole process". The reset point
   is picked so a deterministic defect (the 86,000-a-day case in 0007) still runs out: see "How the reset is found".
2. **The build waits for 2129 (85%).** A restart must run a new life on the place the first life opened, so the step that
   died runs again (glossary, Recovery; 2129's plan, "What 2135 needs": "restart a process with `runLife` on the place its
   first life opened"). Main has no `runLife` yet: `runProcess` opens the journal inside, and the memory journal gives a
   new, empty place on each open. So the builder writes the laws on main, then builds on top of 2129 once
   https://github.com/kamp-us/tea-fabrika/pull/3246 merges, or stacks on `umut/t2129-journal-laws` if it has not.
3. **A supervised program is final (80%).** `Program.supervise` gives a `Supervised` value that runs like a program but
   that no combinator takes, so `inputs`, `init`, `outputs` or a second `supervise` after it does not compile. Two
   Schedules on one process have no OTP meaning: in OTP a child has one supervisor, and the supervisor above restarts
   that supervisor, not the child. The "supervisor above" arrives with children in 2136.

## The finding on exit reasons (from 2136's comment)

https://github.com/kamp-us/tea-fabrika/issues/2136#issuecomment-7414083214 says no ruled exit reason fits a typed init
failure. **This ticket does not need one (85%).** The Supervisor records only what the restart policy decides: a restart
and the stop when the Schedule ends (glossary, Supervisor: "It does not decide them; the restart policy does"; decision
0007: "The `Supervisor` service only records each restart and stop"). Both are always on a defect. A typed init failure
never restarts (ticket: "A typed error never restarts anything"), so supervise passes it through untouched, writes no
record, and maps no stream end to an exit reason. Mapping every end (`normal`, `shutdown`, `killed`) is 2136's
acceptance criterion ("A process ends with an exit reason"), so the call belongs there.

For 2136, the lean (60%, not decided here): **neither a new reason nor `defect`.** The glossary already says a failed
init means "the process does not start", and OTP's `start_link` hands out a pid only after `init` returns; an init that
returns `{error, Reason}` makes the start call fail, with no exit. Folding it into `defect` would break the owner's rule on
#1900 for `Process.send`, which keeps mail only "while a restart is owed: the process stopped on a defect". A typed init
failure under `defect` would keep mail for a restart that never comes. That argument is strong (90%) whatever 2136 picks.

## How others do it

- **Erlang/OTP** (https://www.erlang.org/doc/system/sup_princ.html, read for this plan). Restart intensity: "If more than
  MaxR number of restarts occur in the last MaxT seconds", the supervisor ends its children and then itself, with reason
  `shutdown`, and "the next higher-level supervisor takes some action". A `transient` child "is restarted only if it
  terminates abnormally", abnormal being "an exit reason other than normal, shutdown, or {shutdown,Term}". Our rule is
  OTP's `transient` child: restart on a defect only. We differ in one place, by 0007: the stop fails the stream with the
  child's own defect, not `shutdown`, so the level above sees the cause. The page says nothing on a start that fails
  during a restart.
- **Elm** has no supervision: failure is a `Result` value the update handles. That is our typed error: kept in the
  program, never a restart.
- **Effect** (4.1.3, installed). `Stream.retry(stream, schedule)` (`Stream.ts:10413`) re-runs the whole stream, its
  acquires included, on a typed error; a defect is not retried; the Schedule resets on the next element. It is built on
  `Channel.retry`, which drives the Schedule with `Schedule.toStepWithMetadata` (`Schedule.ts:392`): each step sleeps the
  Schedule's delay, gives `attempt` and `duration`, and ends with `Done` when the Schedule is out. We use the same
  driver, because `Stream.retry` itself cannot be used: it retries typed errors, skips defects, and re-runs the input.
- **Akka's `BackoffSupervisor`** resets its backoff after a set time of health (`resetBackoffAfter`), the same idea as
  `Stream.retry`'s reset and OTP's window.

## Searched first

`rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks` for "supervis", "restart polic" and
"exit reason". Hits read: decisions 0007, 1811, 1715; patterns `effect-state-and-time.md` (today's hand-built supervisor
in `next/packages/libfabrika/src/runtime/Runner.ts`), `effect-differences-say-why.md` (row: "The supervisor's backoff as
a saved tea machine, not a `Schedule`, because a `Schedule` cannot be saved across a sleep") and
`effect-tagged-value-is-matched.md`. Also read: `kalfa/program/GLOSSARY.md` and `README.md`, the plans for 2127, 2128 and
2129, and the 2129 and 2130 diffs.

The `effect-differences-say-why.md` row is about the Durable Object runner, which sleeps and loses memory. 0007 rules a
`Schedule` for `Program.supervise`, and the Cloudflare runner (2146) is where a saved backoff comes back. This plan notes it
and does not reopen it.

## The shape

### Public (a sketch; nothing type-checked)

```ts
// src/Program.ts, beside make, inputs, outputs and init.

/** A supervised program: it runs like its program, and no combinator takes it. */
export interface Supervised<Name extends string, Args, In, Out, E, R, I> extends Pipeable.Pipeable {
  readonly [SupervisedTypeId]: { readonly name: Types.Invariant<Name> };
  (
    ...args: [Args] extends [never] ? [] : [args: Args]
  ): <E2, R2>(
    input: Stream.Stream<In, E2, R2>,
  ) => Stream.Stream<
    Out,
    E2 | InitError<I>,
    Exclude<R, State.Any | State.Write> | R2 | Journal | Supervisor
  >;
}

/** What `restart` is: the Schedule is handed each defect's Cause, as `Stream.retry`'s is handed each error. */
export interface SuperviseOptions<RS> {
  readonly restart: Schedule.Schedule<unknown, Cause.Cause<never>, never, RS>;
}

export const supervise: {
  <RS>(
    options: SuperviseOptions<RS>,
  ): <Name extends string, Args, In, Out, E, R, I>(
    self: Program<Name, Args, In, Out, E, R, I>,
  ) => Supervised<Name, Args, In, Out, E, R | RS, I>;
  <Name extends string, Args, In, Out, E, R, I, RS>(
    self: Program<Name, Args, In, Out, E, R, I>,
    options: SuperviseOptions<RS>,
  ): Supervised<Name, Args, In, Out, E, R | RS, I>;
} = dual(2, (self, options) => superviseProgram(partsOf(self), options.restart)); // internal/supervise.ts
```

```ts
// src/Supervisor.ts (new public file; the root exports `Supervisor`, as 1765's entry-point list says).

/** Why a supervised process stopped: a defect, named by its class, never its message. 2136 adds the other exit reasons. */
export const Defect = Schema.TaggedStruct("defect", { class: Schema.String });

/** The restart policy started the process again. */
export const Restart = Schema.TaggedStruct("restart", {
  program: Schema.String, // the program's name; 2136 adds the process name and the pid
  restarts: Schema.Int, // this restart's number since the last reset: 1, 2, ...
  reason: Defect,
  wait: Schema.Int, // the Schedule's delay before the new life, in milliseconds
  at: Schema.DateTimeUtc, // when the life stopped, by the app's Clock
});

/** The restart policy ran out: the process stops and waits for a person. */
export const Stop = Schema.TaggedStruct("stop", {
  program: Schema.String,
  restarts: Schema.Int, // how many restarts came before it since the last reset
  reason: Defect,
  at: Schema.DateTimeUtc,
});

export const Entry = Schema.Union([Restart, Stop]);
export type Entry = typeof Entry.Type;

/** Records each restart and each stop of a supervised process. It decides nothing. No default: the app picks it. */
export class Supervisor extends Context.Service<
  Supervisor,
  { readonly record: (entry: Entry) => Effect.Effect<void> }
>()("@kalfa/program/Supervisor") {}
```

```ts
// src/SupervisorMemory.ts, served as `@kalfa/program/memory` and holding nothing else (#1900, #1783).

/** The Supervisor's records in memory, read back in order. */
export class SupervisorMemory extends Context.Service<
  SupervisorMemory,
  { readonly records: Effect.Effect<ReadonlyArray<Entry>> }
>()("@kalfa/program/SupervisorMemory") {
  /** Gives `Supervisor` and `SupervisorMemory` over one list: what is recorded is what `records` reads. */
  static readonly layer: Layer.Layer<Supervisor | SupervisorMemory>;
}
```

Calls made here, each in one line:

- **No default Supervisor** (85%). 1783 made `Journal` a plain service with no default ("the app always picks its
  backend"); the principle covers this service too. Only a supervised program's stream needs it.
- **The Schedule's input is the defect's Cause** (85%): `Stream.retry` hands its Schedule the error, and a defect's whole
  value is its Cause. The record holds only the class, so no message leaves the process.
- **A defect's class** is `error.name` for an `Error` and `typeof` for anything else, read from the first `Die` reason
  (`Cause.findDefect`). A schema-made tagged error's `name` is its tag; the builder checks this on 4.1.3.
- **`Supervised` is its own interface** (80%) rather than an eighth type parameter on `Program`. A new parameter would
  change every signature in `Program.ts`, which both other lanes edit; the new interface adds lines and changes none.

### Underneath: `src/internal/supervise.ts` (a sketch)

```ts
/** One supervised process: one place, one read of the input, lives in a row until the input ends or the Schedule ends. */
export const superviseProgram = (parts: Parts, restart: Schedule.Schedule<unknown, Cause.Cause<never>, never, unknown>) =>
  register(callable((options, input) =>
    Stream.unwrapScoped(Effect.gen(function* () {
      const opened = yield* Effect.flatMap(Journal, (journal) => journal.open); // once per process, never per life
      const shared = yield* sharedInput(input);   // Stream.rechunk(1), then Stream.toPull once; each life reads the same pull
      const watched = watch(parts);               // wraps parts.step and parts.init to note each body's span and start
      let step = yield* Schedule.toStepWithMetadata(restart); // per process: one program's restarts never count against another's

      const life = (): Stream.Stream<unknown, unknown, unknown> =>
        runLife(watched.parts, options, opened, shared.stream).pipe(
          Stream.catchCause((cause) => {
            if (!Cause.hasDies(cause) || shared.failed()) return Stream.failCause(cause); // typed, interrupt, the input's own
            return Stream.unwrap(restartAfter(cause));
          }),
        );

      const restartAfter = (cause: Cause.Cause<unknown>) => Effect.gen(function* () {
        if (watched.pastRecovered()) step = yield* Schedule.toStepWithMetadata(restart); // the reset, see below
        const at = yield* DateTime.now;
        const last = watched.lastSpan();          // the span of the body that died: program.step or program.init
        return yield* step(dieOnly(cause)).pipe(
          Effect.withSpan("program.restart", { links: last === undefined ? [] : [{ span: last, attributes: {} }], attributes: {...} }),
          Effect.tap((meta) => supervisor.record(Restart.make({ ..., restarts: meta.attempt, wait: Duration.toMillis(meta.duration), at }))),
          Effect.as(life()),
          Pull.catchDone(() => supervisor.record(Stop.make({ ... })).pipe(Effect.as(Stream.failCause(cause)))),
        );
      });

      return life();
    })),
  ), parts);
```

- **One place for every life.** A restart is `runLife` on the place the first life opened, so it recovers: confirmed steps
  stay, and the step that died runs again first (2129, J3). Opening a place per life would lose the states on the memory
  journal and keep them on a ledger journal, so the same program would act two ways.
- **One read of the input.** The input is pulled once, one message per pull (`Stream.rechunk(1)` before `Stream.toPull`).
  A life that dies holds no message the next life cannot get: the message it was on is in the journal, and the rest are
  still in the pull. `Stream.retry` would run the input again from the start, so `Stream.make(1, 2, 3)` would send `1`
  twice.
- **What restarts:** a Cause with a `Die` in it, from the process: an init, a step, an encode failure or an outputs run, a
  step that interrupted itself among them (2128 made that a defect). **What does not:** a Cause with no `Die` (a typed
  init error, the input's typed error, a hard stop), and anything the shared input failed with, defect or not, because
  the input is not the process. OTP restarts the child, never what feeds it.
- **When the Schedule ends**, the stream fails with that last life's Cause, unchanged, and nothing waits on a timer. A hard
  stop during the Schedule's wait interrupts the wait, and writes no record: a person stopped it, not the policy.

### How the reset is found

`watch` wraps the step and init bodies (`Body` keeps its shape in both other lanes). A wrapped body notes its span
(`Effect.currentSpan`, inside `program.step` or `program.init`) and that it started. **A restarted life is past the step it
recovered once a second body starts in that life**: bodies run one at a time, and a body starts only after the one before
it was folded, so the recovered step is confirmed. A defect that strikes after a good body, such as a write its schema
cannot encode, never lets a second body start, so it still runs the Schedule out. Resetting on "a body ended well" instead
would loop forever on that case.

The reset happens at the next defect: the step from `toStepWithMetadata` is made again, as `Channel.retry` does on its
first element. A hook in `runLife` that says "confirmed" would be cleaner; it is left out only to keep this lane out of
`process.ts`, and is a two-line change once 2129 and 2130 land.

## One value traced

`counter` (init sets `seen` to `start`; a step adds `n`; outputs show `seen`), args `{ start: 10 }`, input
`Stream.make(1, 2, 3)` (one chunk), restart `Schedule.recurs(1)`, and the step for `2` dies on its first run only.

1. The supervised stream opens one place. The input is rechunked to `[1] [2] [3]` and pulled once.
2. Life 1: init runs, `seen` = 10. Step `1`: `seen` = 11, output `11`. Step `2` begins: its message is saved, the body
   notes its span `S2`, then dies with `Error("flaky")`. Life 1's stream fails with a `Die`.
3. The Cause has a `Die` and the input did not fail, so this restarts. No second body started after recovery, since this
   is the first life: no reset. `DateTime.now` is `t0`. The Schedule's step gives `attempt: 1`, `duration: 0`. The
   `program.restart` span links to `S2`. The record is `{ _tag: "restart", program: "counter", restarts: 1, reason: {
   _tag: "defect", class: "Error" }, wait: 0, at: t0 }`.
4. Life 2 runs `runLife` on the same place. tea's log holds `seen` = 11 and an unconfirmed step `2`: it runs again first,
   now well, `seen` = 13, and life 2 shows `13` once. Init does not run again.
5. Life 2 pulls `[3]` from the same pull: a second body starts in this life, so a later defect would reset the Schedule.
   `seen` = 16, output `16`. The pull is done; life 2 ends well; the supervised stream ends well.
6. The stream gave `[11, 13, 16]`, the same as a run with no defect. `SupervisorMemory.records` gives the one restart.

With `Schedule.recurs(0)`, step 3 ends the Schedule: the record is `{ _tag: "stop", program: "counter", restarts: 0,
reason: { _tag: "defect", class: "Error" }, at: t0 }`, and the stream fails with life 1's Cause, whose defect is the same
`Error("flaky")` object.

## Generators

Each run is drawn with Effect's `Arbitrary` on a fixed seed, as the package's other laws are. Laws run under `TestClock`.

- **(a) defects against the budget:** a step k that dies on its first d runs, d from 0 to m + 2, under `Schedule.recurs(m)`,
  m from 0 to 3. It covers "recovers before the budget", "exactly at it" and "past it".
- **(b) how the input is chunked:** one chunk, one message per chunk, or drawn chunk sizes. Reaches the one-read check: it
  passes every earlier check (the step and the restart work), and only a life that drops the rest of a chunk fails it.
- **(c) where the defect is:** init's body, a step's body, a write its schema cannot encode after a good body, the outputs
  run, a step that interrupts itself, a throw before the body gives its Effect.
- **(d) a defect on every run:** step k always dies, by a body throw and by an encode failure. Reaches the reset check: it
  passes the restart checks and only a wrong reset point never runs out.
- **(e) side by side:** two processes of one program and one process each of two programs, under one journal layer and
  one `SupervisorMemory.layer`; one of them dies on every run.
- **(f) what never restarts:** a step's typed error, an init's typed error, the input's typed error, the input's defect, a
  hard stop (fiber interrupt), and a hard stop during the Schedule's wait.
- **(g) delays:** `Schedule.spaced(w)` with w drawn from 1 to 60 seconds, and `Schedule.exponential` with a drawn base.
- **(h) flaky then healthy:** defects spread so that no more than m come with no confirmed step between them, and more
  than m in all. Reaches the reset: it passes (a) and only a missing reset fails it.
- **(i) defect values:** an `Error` with a drawn message, a schema tagged error, a thrown string, a thrown number. Reaches
  the class rule: the message never shows.

## Laws

Every law runs in memory on every pull request. None is host-only. Type laws sit in `Supervise.types.test.ts` in the form
of `Program.types.test.ts`.

| Law                                                                                                                                                                                                                                                                                                                                                                   | Kind                              | Generator   | Plant                                                                                                                                                                                                                     | Where                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| ST1, dual: `Program.supervise(p, { restart })` and `p.pipe(Program.supervise({ restart }))` give the same `Supervised` type; its stream's error is the program's (input's and init's), and its requirements add `Supervisor` and the Schedule's own                                                                                                                   | type                              | type        | leave `Supervisor` out of the stream's requirements: the `Supervisor` line compiles without it, red; keep only the data-last form: the data-first line red                                                                | kalfa/program/src/Supervise.types.test.ts |
| ST2, final: `Program.inputs`, `Program.init`, `Program.outputs` and `Program.supervise` on a `Supervised` value do not compile                                                                                                                                                                                                                                        | type                              | type        | make `Supervised` extend `Program`: the four lines compile, red                                                                                                                                                           | kalfa/program/src/Supervise.types.test.ts |
| ST3, the Schedule's input: a `Schedule.recurs(3)` fits; a Schedule whose input is `string` does not; a Schedule that can fail does not                                                                                                                                                                                                                                | type                              | type        | type `restart` as `Schedule<unknown, unknown, unknown, RS>`: the string line compiles, red                                                                                                                                | kalfa/program/src/Supervise.types.test.ts |
| S1, a restart recovers: for (a) with d at most m, over (b) and (c), the outputs equal `expected` for the same messages with no defect, plus the recovered step's output once; each message's step is confirmed once and none is lost; the states go on from the last confirmed step; init runs once unless init itself died. 200 runs                                 | test                              | (a) (b) (c) | wrap the run in a retry that runs the input again: (b) red, `1` twice; open a new place per life: the states line red; `Stream.toPull` with no rechunk: (b) red, messages lost; run init on every life: the init line red | kalfa/program/src/Supervise.test.ts       |
| S2, the Schedule ends: for (a) with d past m, the records are m `restart` then one `stop`; the stream fails with the last life's Cause (its reasons equal, the defect the same object); after `TestClock.adjust` of a day, no body runs again and no record is added. 200 runs                                                                                        | test                              | (a) (c)     | fail with `new Error("restarts ran out")`: red; keep the first life's Cause: red where the drawn defects differ per life; after the Schedule ends, start again with a fresh Schedule after a sleep: the day line red      | kalfa/program/src/Supervise.test.ts       |
| S3, one process's restarts are its own: for (e), the healthy processes' outputs and records are what they would be alone; the crash-looping one runs out after exactly m restarts, counted alone. 100 runs                                                                                                                                                            | test                              | (e)         | make the Schedule's step once in `supervise`, per program: red when two processes of one program run                                                                                                                      | kalfa/program/src/Supervise.test.ts       |
| S4, a typed error never restarts: for each case of (f), the supervised run's outputs, exit and reporter calls equal the same program's unsupervised run, and no record is written                                                                                                                                                                                     | test                              | (f)         | restart on any failed Cause (`Cause.isFailure`): the typed lines red; restart on the input's defect: that line red; record a stop on a hard stop during the wait: red                                                     | kalfa/program/src/Supervise.test.ts       |
| S5, the level above sees it: when the Schedule ends, `Stream.catchCause` around the supervised stream is handed a Cause with `Cause.hasDies` true and the same defect object, and `Effect.exit` of the run is a failure with it. 100 runs                                                                                                                             | test                              | (a) (c)     | end the stream well after the `stop` record: red; swap the defect for a typed `Stopped` error: red                                                                                                                        | kalfa/program/src/Supervise.test.ts       |
| S6, the records: for every drawn run, each `restart` record's `program`, `restarts` (1, 2, ...), `wait` (the Schedule's delay) and `at` (the `TestClock` time of the stop) are right, and each `reason` is `{ _tag: "defect", class }` with the class from (i); no record's JSON holds the defect's message; every record decodes with `Entry`. 200 runs              | test                              | (a) (g) (i) | put `String(defect)` in `class`: (i) red; record `wait` as the attempt: (g) red; read `at` after the wait: (g) red                                                                                                        | kalfa/program/src/Supervise.test.ts       |
| S7, the restart span: each restart makes one `program.restart` span with `kalfa.program.name`, `kalfa.program.restarts` and `kalfa.program.defect` (the class); it links to the span of the body that died in the life before (a `program.step`, or `program.init` when init died); it holds no message or state value; each life has its own `program.run`. 100 runs | test                              | (a) (c) (i) | link to the life's `program.run`: red; link to the life's first step: red where k > 1; make no span: red                                                                                                                  | kalfa/program/src/Supervise.test.ts       |
| S8, the wait: under (g), the next life's first body starts no sooner than the Schedule's delay after the stop, and starts once the `TestClock` passes it. 100 runs                                                                                                                                                                                                    | test                              | (g)         | drive the Schedule with `Schedule.toStep` and no sleep: red                                                                                                                                                               | kalfa/program/src/Supervise.test.ts       |
| S9, the reset: under (h), the process never runs out and its stream gives `expected`; under (d), it still runs out after exactly m restarts. A run that passes 50 lives fails the law rather than hang. 100 runs                                                                                                                                                      | test                              | (d) (h)     | never reset: (h) red; reset when a body ends well: (d) red, the encode case never runs out                                                                                                                                | kalfa/program/src/Supervise.test.ts       |
| P1, changed: the exports add `"./memory": "./src/SupervisorMemory.ts"`, a file that exists                                                                                                                                                                                                                                                                            | scenario: the manifest at head    | scenario    | drop the `./memory` export: red                                                                                                                                                                                           | kalfa/program/src/Package.test.ts         |
| P2, changed: the root exports `Journal`, `Program`, `State` and `Supervisor`; `Program` adds `supervise`; `Supervisor.ts` and `SupervisorMemory.ts` hold none of the engine's words                                                                                                                                                                                   | scenario: the source at head      | scenario    | leave `Supervisor` out of the root: red                                                                                                                                                                                   | kalfa/program/src/Package.test.ts         |
| P4, the memory entry holds only the Supervisor's records: `@kalfa/program/memory`'s exports are exactly `SupervisorMemory`, and it gives no `Journal` layer                                                                                                                                                                                                           | scenario: the entry point at head | scenario    | export a memory journal from it too: red                                                                                                                                                                                  | kalfa/program/src/Package.test.ts         |

S1 to S9 use generated runs. P1, P2 and P4 read files at head: no generated input says what a file holds.

## Acceptance criteria and their laws

| Criterion                                                                                           | Laws           |
| --------------------------------------------------------------------------------------------------- | -------------- |
| `Program.supervise` is dual                                                                         | ST1            |
| A defect restarts by the Schedule; one program's restarts never count against another's             | S1, S3, S8, S9 |
| When the Schedule ends, no timer starts it again, and the stream fails with the defect's cause      | S2             |
| A supervisor above sees that failure                                                                | S5             |
| Each restart and stop is a record; `@kalfa/program/memory` gives the records and holds nothing else | S6, P1, P4     |
| A typed error never restarts anything                                                               | S4, ST3        |
| Each restart is a span that links to the stopped run's last step                                    | S7             |

## Working beside 2129 and 2130

Both lanes rewrite the same core files. This lane puts its work in new files and touches shared files by a few lines.

| File                       | 2129 (#3246)                                      | 2130 (#3243)                       | This lane                                                   |
| -------------------------- | ------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------- |
| `src/internal/process.ts`  | `runLife` split out, +135 -65                     | arrival mints a delivery, +117 -18 | one word: `export` on `runLife`                             |
| `src/internal/parts.ts`    | new, `register`, `partsOf`, `given`, `messagesOf` | new, `register`, `partsOf`         | none; uses `register` and `partsOf`                         |
| `src/Program.ts`           | `build` uses `register`, `input` schema           | `Step`, `deliver`                  | adds `Supervised`, `supervise` (about 45 lines, at the end) |
| `src/index.ts`             | module doc                                        | module doc, `Program` line         | one export block for `Supervisor`                           |
| `package.json`             | `./test` export, optional peers                   | none                               | `./memory` export                                           |
| `src/Package.test.ts`      | P1, P2                                            | P2                                 | P1, P2, new P4                                              |
| `README.md`, `GLOSSARY.md` | Recovery, Testing, Confirmed step                 | Step's delivery                    | a new Supervise section; Restart, Supervised lines          |

- **Clashes are certain** in `Package.test.ts` (P1's export list and P2's key lists, in all three lanes), `index.ts`,
  `README.md` and `GLOSSARY.md`. Each is a list or a paragraph; whoever lands second merges by hand.
- **2129 and 2130 clash with each other** on `internal/parts.ts` (both create it, with different contents) and
  `process.ts`. This lane needs both `register` and `runLife` from 2129; it reads nothing 2130 adds.
- `Program.test-support.ts` is not touched (2129 cuts 42 lines from it). This lane's generators and its tracer, which
  also keeps span links, go in `Supervise.test-support.ts`.

## Files

| File                                        | Kind       | Product lines expected   | What                                                                                 |
| ------------------------------------------- | ---------- | ------------------------ | ------------------------------------------------------------------------------------ |
| kalfa/program/src/internal/supervise.ts     | build, new | 150                      | one place, the shared input, `watch`, the Schedule driver, records, the restart span |
| kalfa/program/src/Supervisor.ts             | build, new | 60                       | `Defect`, `Restart`, `Stop`, `Entry`, the `Supervisor` service                       |
| kalfa/program/src/SupervisorMemory.ts       | build, new | 35                       | `SupervisorMemory` and its `layer`                                                   |
| kalfa/program/src/Program.ts                | build      | 45                       | `Supervised`, `SuperviseOptions`, `supervise`                                        |
| kalfa/program/src/internal/process.ts       | build      | 1                        | `export` on `runLife`                                                                |
| kalfa/program/src/index.ts                  | build      | 8                        | the `Supervisor` export and the module doc                                           |
| kalfa/program/package.json                  | build      | 1                        | the `./memory` export                                                                |
| kalfa/program/README.md                     | docs       | 45 lines of prose        | "Supervise", with the example above and the four rules                               |
| kalfa/program/GLOSSARY.md                   | docs       | 10 lines of prose        | see "New words"                                                                      |
| kalfa/program/src/Supervise.test.ts         | laws, new  | 0 (about 400 test lines) | S1 to S9                                                                             |
| kalfa/program/src/Supervise.types.test.ts   | laws, new  | 0 (about 110)            | ST1 to ST3                                                                           |
| kalfa/program/src/Supervise.test-support.ts | laws, new  | 0 (about 250)            | the flaky programs, generators (a) to (i), a tracer that keeps links                 |
| kalfa/program/src/Package.test.ts           | laws       | 0 (about 25)             | P1, P2, P4                                                                           |

About 300 product lines in all, and about 800 test lines. A changeset for `@kalfa/program`, as 2130 adds one.

## Existing tools

- `Schedule.toStepWithMetadata` drives the Schedule, sleeps its delay and gives `attempt` and `duration`: no backoff by hand.
- `Stream.toPull` and `Stream.rechunk` share one input across lives; no queue of our own.
- `Effect.withSpan`'s `links` and `Effect.currentSpan` make and find the spans: no span store.
- `DateTime.now` reads the app's `Clock`, so `TestClock` drives the times.
- No helper in the repo or on npm does this; libfabrika's `runtime/internal/supervisor.ts` is today's frozen code and
  computes backoff by hand.

## New words, for `kalfa/program/GLOSSARY.md`

- **Restart** (new): a supervised process stopped by a defect starting again on its own place, under the same process
  name, by its restart policy. The step that died runs again first. _Avoid_: retry, respawn, reboot.
- **Restart policy** (changed line): add "It counts again from zero once a restarted process gets past the step it ran
  again." and "It is a `Schedule`, given where the program is supervised."
- **Supervised program** (new): a program given a restart policy with `Program.supervise`. It runs like its program and
  takes no more combinators. _Avoid_: managed program, guarded program.
- **Supervisor** (changed line): add "It records the restart number, the defect's class, the wait and the time; never the
  defect's message."

Code names, not domain words: `watch`, `sharedInput`, `superviseProgram`, `Entry`.

## Settings

The restart Schedule is the setting: the app passes it with `supervise`, and there is no default. The 50-life cap in S9 is
a test bound, not a product limit.

## What fact is lost if not recorded now

Nothing that later can rebuild. Each record keeps the restart number, the class, the wait and the time, which exist only at
the restart. The process name and the pid do not exist until 2136, which adds them to the records. Memory records are lost
when the app stops, by design; the ledger records come with `@kalfa/program/ledger`.

## Size

1. **Laws, red** (about 4 agent hours): `Supervise.test-support.ts`, `Supervise.test.ts`, `Supervise.types.test.ts`, P1, P2
   and P4. They can be written on main.
2. **Records** (about 1 hour): `Supervisor.ts`, `SupervisorMemory.ts`, the export, the root. P1, P2, P4 and S6's decode turn
   green.
3. **Supervise** (about 4 hours), on top of 2129: `internal/supervise.ts` and `Program.ts`. S1 to S9 and ST1 to ST3 turn
   green.
4. **Docs** (about 1 hour): README, glossary, changeset. Then `pnpm format`, `pnpm lint`,
   `turbo run test typecheck --affected`, `pnpm check`.

## Records

The plan writes no decision: every call here follows 0007, 1811, 1783 or #1900, or is the build's choice. The glossary lines
above land with the pull request.

## What this cannot tell us

- Nothing was built or type-checked. `Supervised`'s call signature, `dual`'s inference of `RS` and the `links` option are
  sketches read from the installed sources.
- Whether a Durable Object runner can keep a `Schedule` across a sleep: it cannot, by the pattern note, so 2146 needs a
  saved restart count. This plan does not design it.
- How the "supervisor above" looks once processes have parents (2136). Today it is whatever runs the stream.
- The reset point rests on bodies running one at a time; if a later ticket runs steps side by side, `watch` must change.

## Open questions

Each has a lean; the lead can answer all of them.

1. Schedule resets once a restarted life gets past the recovered step? Lean yes, 75%.
2. Build waits for #3246 (or stacks on it)? Lean yes, 85%.
3. Supervised program final: no combinator after `supervise`, no double supervise? Lean yes, 80%.
4. Typed init failure: no exit reason needed in 2135, call left to 2136? Lean yes, 85%. For 2136: not `defect`, 90%;
   "no exit, the start failed", 60%.
5. Supervisor service with no default, like `Journal`? Lean yes, 85%.
6. Schedule handed the defect's Cause, not the reason value? Lean Cause, 85%.

## Findings

1. **2129's sketch and diff disagree on `runLife`'s export.** The 2129 plan's sketch writes `export const runLife`; the diff
   in https://github.com/kamp-us/tea-fabrika/pull/3246 has `const runLife`, not exported. This lane adds the one word.
2. **2129 and 2130 both create `src/internal/parts.ts`**, with different contents (2130's imports `Parts` from
   `process.ts`; 2129's moves `Parts` into it). Whichever lands second must merge the two by hand.
3. **The 1765 answers still list `Journal` as "a Reference with a memory default"** in their entry-point list; 1783 and the
   2026-12-04 note on 1765 superseded it. No fix here.
