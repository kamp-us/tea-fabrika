Plancheck-Version: 3

# Plan: @kalfa/program, the laws every journal passes, recovery, and one step run alone (ticket 2129)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`. It is not today's frozen version and not `next/`.
The ticket is https://github.com/kamp-us/tea-fabrika/issues/2129, step 1 of the program chain
(https://github.com/kamp-us/tea-fabrika/issues/3189#issuecomment-7404166848). Its parent is the settled protocol,
https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900. It builds on the merged 2126 and 2128, whose plans are
`.kalfa/quests/kalfa-program-2126-PLAN.md` and `.kalfa/quests/kalfa-program-2128-PLAN.md`. It lands as one pull
request. Three lanes run in this package at the same time: 2127 (Init), 2130 (delivery id and metadata) and 2135
(supervise). The files they are likely to touch are named under "Files".

```ts
import { Journal, Program, State } from "@kalfa/program";
import { step, suite } from "@kalfa/program/test";
// The whole idea, as a sketch. Read against Effect 4.1.3 and tea 0.31.0 as installed; nothing was run.
import { Effect, Schema } from "effect";

// 1. Every journal's own test file calls the one suite with its Layer. The memory journal's is this file.
suite("memory journal", { journal: () => Journal.layerMemory });

// 2. A test runs one step alone, from values it names, with no stream and no journal.
const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });
const Lookup = Schema.TaggedStruct("lookup", { user: Schema.String });
const github = Program.make("github").pipe(
  Program.inputs(Lookup, function* () {
    yield* Seen.update((n) => n + 1);
  }),
);

const after = yield * step(github, Lookup.make({ user: "octocat" }), { states: [[Seen, 3]] });
after.exit; // Exit.void: the step ended well
after.read(Seen); // 4
```

And underneath, with no new public call: a process's steps go on tea's durable log, so a second life of a process on
the same journal runs again only the step that was cut off.

## Doubts, at the top

Each is a call the lead can overrule. The two under 80% come first.

1. **A recovered step shows its output once, at the start of the next life (75%).** 2126 says outputs emit after each
   step that ends well. A recovered step is a step, so the next life's stream starts with its output, before any new
   message. The other reading is that a restart shows nothing until a new message. I lean to "emit", because a reader
   of the stream then sees the values the recovered step made, and nothing is shown twice: the cut life never showed
   it.
2. **The laws suite follows the Ledger's `/test` shape, with `vitest` and `@effect/vitest` as optional peers (80%).**
   `kalfa/ledger/src/LedgerTest.ts` and `kalfa/telemetry/src/StoreTest.ts` export functions that call `describe` and
   `it.effect.prop`, and the Ledger lists both test packages as optional peers. The other shape, a plain list of
   Effects that the caller loops over (tea's `journalConformance` returns results this way), keeps the manifest as it
   is. I lean to the repo's own shape, because a reader who knows one `/test` entry knows this one. It changes law P1
   of `Package.test.ts`.
3. **Program's journal moves now from tea's plain `memoryStore` to tea's durable log (`eventSourcedStore` over
   `memoryJournal`) (85%).** This is what 2126's plan said 2129 would do ("`Opened` is the one value to swap for tea's
   logged store"), what decision 0052 needs for `Tool.deferred` (`owed()` needs a logged invocation), and what 2140
   adapts ("through a small adapter to tea's log"). tea marks both `experimental`. The other way, a pending marker in
   the Model on the plain store, would work for this ticket alone and be thrown away at 2133 or 2134.
4. **A step is confirmed when the journal holds tea's confirmation of it (80%).** tea admits a step's answer and
   confirms it in two writes (see Findings 1). A life cut between them runs the step's body again on the next life,
   and its writes are kept once, since the answer's id is already in the log. That is tea's stated promise, "effects
   are at-least-once" (`docs/explanation/durability-model.md`), and the glossary's Tool already plans for a step that
   runs again. Law J7 pins it. Closing the window, by confirming in the answer's own write (`answerTo`), is the Tool
   tickets' call.
5. **States and messages are saved in their JSON form, `Schema.toCodecJson(schema)` (85%).** tea's durable log keeps
   text, and so will the Ledger. 2126 saved each state in its plain encoded form, which for `Schema.Date` is a `Date`,
   and that does not survive text. Nothing is saved anywhere yet, so no saved value changes shape.
6. **Calls, not questions (90% or more):** a typed error confirms its step, so it is never run again after a restart
   (glossary, Error: "the process keeps going"); a defect leaves its step unconfirmed, so the next life runs it again
   (decision 0052: "a defect leaves the step unconfirmed, as any step"); a recovered step's span carries
   `kalfa.program.recovered: true` and other steps carry no such attribute; `Journal.open` keeps its signature.

## What changes, in one paragraph

Each process's steps go on tea's durable log in its journal place: a message is written down before its step runs,
and the step's answer and its confirmation after. A second life of a process on the same opened place reads the log,
gets the last kept values, and runs again only a step that has no answer yet. A step confirmed before the stop never
runs again, a typed error included. A defect leaves its step unconfirmed. Each state and each message is kept in its
JSON form, and a state is still decoded only at its first read, so a saved value that no longer fits its schema is a
defect there and not at start. A new entry point, `@kalfa/program/test`, holds the laws every journal passes, as one
`suite`, and `step`, which runs one step from named values. `Journal.layerMemory` passes the suite.

## How others do it

- **Erlang/OTP.** A `gen_server` keeps its state in memory; a crash restarts it from `init`, and the message that
  crashed it is gone. Durable state is the author's job (`dets`, Mnesia). Program goes further than OTP here, as decision
  0068 already says: a step cut off runs again from the saved values. It follows OTP in what "again" means: a supervisor
  restart reruns the unfinished step, and a deterministic defect then stops it again, until the restart policy runs out
  and a person looks.
- **Elm.** No persistence in the language. The Elm debugger exports and imports the message history and folds it again.
  That is replay from the start, which the glossary's Recovery rules out ("nothing is replayed from the start").
- **tea (our base).** `docs/explanation/durability-model.md` and `docs/how-to/make-durable.md` in the installed tea
  0.31.0: a `LoggedStore` (ADR 0038) "admits a message before the reducer runs, keeps committed State and the deliveries
  still owed, and on a wake never runs a committed reducer again". `eventSourcedStore(journal, options)` from
  `@demlik/tea/persistence` builds one over a `Journal`, an ordered store of text, and `memoryJournal()` from
  `@demlik/tea/mem` is the memory one. Read in the engine source: `boot()` folds pending messages without running
  Cmds, then `runDeliveries` runs every owed Cmd; a cell that dies or is interrupted marks its delivery failed, so it
  stays owed; a cell's declared failure becomes `<cmd>_err` and is confirmed (`settleCellExit` in the Effect engine).
  tea also ships `journalConformance` (K1 to K8) in `@demlik/tea/pbt`: the laws a text-journal driver passes. Our suite
  is one level up: the laws a Program journal passes, seen through a program.
- **Akka Persistence (from memory, not re-read).** A journal plugin proves itself by extending the plugin TCK's
  `JournalSpec` with its own config: one shared spec, each backend's test calls it. That is the shape of `suite`.
- **Temporal, Restate and Effect's workflow `Activity` (from memory, and decision 0052).** Each records every
  activity's result and replays the workflow body from the start, skipping recorded activities. Program does not replay
  the body: it keeps a snapshot of states and reruns one step. The Tool tickets (2133, 2134) bring the saved answers.
- **In this repo.** `kalfa/ledger/src/LedgerTest.ts` (laws in `src/laws/`, one file each, a `Subject` that makes a
  fresh backend per run) and `kalfa/telemetry/src/StoreTest.ts`. This plan follows them.

## Searched first

- `rg -il "recover|journal|conformance|laws every|/test"` over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks`. Read: 0052 (a defect leaves the step unconfirmed; tea's `owed()` and
  `answerTo` underneath), 0065 (OTP's model and words), 0068 (a step cut by a crash runs again from saved values; a
  saved value that no longer fits is a defect at its first read; a test runs one step from states it names), 0090 (the
  ledger journal's read, decide, append). 0009 and 0048 name the entry points. No note settles how the laws are
  shaped; the Ledger's `/test` is the nearest pattern.
- Helpers: Effect's own `Arbitrary.checkEffect` and `it.effect.prop` (installed `@effect/vitest`), tea's
  `eventSourcedStore` and `memoryJournal`. Nothing new from npm.

## The shape

### `@kalfa/program/test` (`kalfa/program/src/ProgramTest.ts`, new)

```ts
// A sketch.
/** A kind of journal, as the laws reach it: a fresh, empty journal for each run of each law. */
export interface Subject<E = never> {
  readonly journal: () => Layer.Layer<Journal, E>;
}

/** The laws every journal passes, J1 to J6, as one Vitest `describe` block named `name`. */
export const suite: <E>(name: string, subject: Subject<E>) => void;

/** One state's value, as a test names it: the declaration and a value of its type. */
export type Given = readonly [State.Any, unknown]; // typed per pair through a const tuple, see T-laws

/** What one step alone left: how it ended, and each state's value after it. */
export interface Stepped<E> {
  readonly exit: Exit.Exit<void, E>;
  /** The value after the step: its write if it ended well, else the value it was given, else the first value. */
  readonly read: <N extends string, A>(state: State.State<N, A>) => A;
}

/**
 * Runs one step of a program from the values the test names, with no stream and no journal. The values go through
 * their JSON form as a real step's do, so a value its schema cannot encode is a defect here too.
 */
export const step: <Name extends string, Args, In, Out, E, R>(
  program: Program.Program<Name, Args, In, Out, E, R>,
  message: In,
  options?: { readonly states?: ReadonlyArray<Given>; readonly args?: Args }, // `args` required when Args is not never
) => Effect.Effect<Stepped<E>, never, Exclude<R, State.Any | State.Write>>;
```

- The call's spelling is the build's (the ticket says so); the sketch is the lean. `args` is required by the type
  when the program declares args, and absent otherwise, as `Given<Args>` already does in `Program.ts`.
- `step` never fails: a typed error, a defect or a self-interrupt is in `exit`, and `read` then gives the values the
  step was given, since nothing it wrote is kept.
- `step` runs the real `runStep` of `internal/step.ts` on a `StepBuffer`, with a `program.step` span. It touches no
  tea machine and no journal.
- The suite and its helpers are shipped code in `src/laws/`, as the Ledger's are. They import `@effect/vitest` and
  `vitest`, which become optional peers. Nothing in the root entry imports them.

### The journal place (`kalfa/program/src/internal/journal.ts`)

```ts
// A sketch. Opened stays opaque and public; what it holds changes.
/** What one opened place holds: a text journal of tea's, and the stream key inside it. */
class Log implements Opened {            // renamed from `Place`: the glossary's Place is where a process runs
  constructor(readonly journal: TeaJournal, readonly key: string) {}
}
export const fromJournal = (journal: TeaJournal, key: string): Opened => new Log(journal, key);
/** A fresh durable store over the place, one per life, as tea's how-to says: a new handle for every run. */
export const storeFor = (opened: Opened): LoggedStore<Saved, MachineMsg, MachineCmd>; // eventSourcedStore(...)
export const openMemory = (): Opened => fromJournal(memoryJournal(), "journal");
```

- `Journal.open` keeps its type: `Effect<Opened, never, Scope>`. A process opens once; each life on that place builds
  a fresh `eventSourcedStore` over it, so each life reads the log from storage. That is what makes the laws mean
  something for 2140, whose place reads a Ledger stream.
- `eventSourcedStore` takes `{ state, message, command }` as tea's small `safeParse` shape. An adapter of a few lines
  turns the machine's Effect schemas into it. Every value in them is already JSON (below).
- 2140 builds its place with `fromJournal(ledgerJournal, "journal/<process name>")` or its own key rule; that is its
  call.

### The machine (`kalfa/program/src/internal/machine.ts`)

```ts
// A sketch of what changes.
const Input = Schema.TaggedStruct("input", { message: Json }); // the message's JSON form
const Dropped = Schema.TaggedStruct("dropped", {}); // a typed error: nothing to fold
const Step = Cmd.make("step", {
  input: Schema.Struct({ message: Json, states: Model }),
  ok: Schema.Struct({ writes: Model }),
  err: [Dropped], // was []: a typed error is now an answer
});
// update: input -> [model, [Step(...)]]; step_ok -> fold writes; step_err -> [model, []]  (unchanged in shape)
```

- `Json` is `Schema.Unknown` checked as JSON at the log's edge; the build picks the exact schema.
- **A typed error is an answer.** The cell fails with `Dropped`, tea mints `step_err`, folds nothing and confirms the
  delivery. The step's `Cause` never goes on the log (it is not JSON): the cell keeps it for the run loop, as today's
  `failure` is kept. So a confirmed typed error is never run or reported again.
- **A defect or a self-interrupt dies,** as in 2128. tea marks the delivery failed, so it stays owed, and the next life
  runs it again.

### The run (`kalfa/program/src/internal/process.ts`)

```ts
// A sketch. runProcess keeps its signature; one life on an opened place is split out for the suite and for 2135.
export const runProcess = (parts, options, input) =>
  Stream.unwrap(Effect.map(Effect.flatMap(Journal, (j) => j.open), (opened) => runLife(parts, options, opened, input)));

export const runLife = (parts, options, opened, input): Stream.Stream<unknown, unknown, unknown>;
```

`runLife` does what `runProcess` does today, with four changes:

1. The tea run gets `store: storeFor(opened)`.
2. Each message is encoded with `Schema.toCodecJson(parts.input)` when it arrives. A message that does not encode is a
   defect of the process. The step decodes it again before the body runs.
3. A flag says the run is booting. Every step cell that runs before `ready` succeeds is a recovered step: its span gets
   `kalfa.program.recovered: true`.
4. After `ready`, the loop reads the kept failure once, as it does after each `dispatch`: a recovered step that ended
   well emits its output, one with a typed error is reported, and one with a defect ends the stream. Then it takes the
   input.

### The step (`kalfa/program/src/internal/step.ts`) and the parts (`kalfa/program/src/Program.ts`)

- `StepBuffer.encoded` writes `Schema.toCodecJson(state.schema)`'s encoded form, and `current` decodes with the same
  codec. Decoding stays at the first read (decision 0068), with `Effect.orDie`, as today.
- `runStep` takes a `recovered` flag for its span, and the message's JSON form, which it decodes inside the step.
- `Parts` gains `input: Schema.Top | undefined`: `Program.inputs` keeps the schema it is handed (today `_schema`).
- The `parts` WeakMap moves from `Program.ts` to a new `internal/parts.ts`, with `register` and `partsOf`, so
  `ProgramTest.ts` can read a program's parts without a new public name on `Program`.

## One value traced

The `github` program above, one process, two lives on one `Journal.layerMemory` place, with JSON forms written out.

1. Life 1 opens the place. The log is empty, so tea writes `birth` with Model `{}`.
2. `lookup octocat` arrives. The loop encodes it to `{"_tag":"lookup","user":"octocat"}` and dispatches `input`. tea
   appends the message, folds it to Model `{}` with one Cmd `step`, and commits `applied` with that Cmd owed as
   delivery 1.
3. Delivery 1 runs: `seen` reads `0`, writes `1`. The step ends well: writes `{ seen: 1 }`. tea admits the answer
   `step_ok` under id `["answer",1,0]`, folds Model `{ seen: 1 }`, commits it, then confirms delivery 1. Outputs emit.
4. `lookup hubot` arrives and becomes delivery 2, owed. Its body reads `1` and waits. The test interrupts the fiber:
   the hard stop. Nothing of delivery 2 is answered or confirmed.
5. Life 2 builds a fresh store over the same place. `readLog` gives Model `{ seen: 1 }`, no pending message (both
   inputs were folded), and one owed delivery, 2.
6. tea runs delivery 2 before `ready`. The cell sees the booting flag, so its `program.step` span says
   `kalfa.program.recovered: true`. The body reads `1` (the saved value, not anything written in life 1's cut step),
   writes `2`, and is confirmed.
7. `ready` succeeds. The loop finds no kept failure, so it emits the output once. Then it takes life 2's input.
8. Counts: delivery 1's body ran once, delivery 2's twice (cut, then recovered). Model `{ seen: 2 }`, as a plain fold
   of the two messages gives.

## Generators

Each law draws from Effect's `Arbitrary` with a fixed seed. One drawn run is a list of messages, each a list of state
operations and how its step ends, as 2126's `draws` are, plus where the first life is cut. Every drawn run applies
every class below that its law names, so no run can pass on less.

- **(a) cut inside a step:** the first life is interrupted while step k's body waits on a `Deferred`, after k-1
  confirmed steps.
- **(b) cut between steps:** every step of the first life is confirmed, and the input waits when the fiber is
  interrupted.
- **(c) a typed error before the cut:** at least one confirmed step of the first life failed with a typed error.
- **(d) a defect in the first life:** the first life ends on a defect in step k. Drawn two ways: a defect only on the
  body's first run, and a defect every time.
- **(e) a state whose encoded form is not JSON:** a `Schema.Date` state (encoded form a `Date`), written in the first
  life and read in the second. It passes every earlier check (it encodes and decodes in one life) and reaches the
  JSON form.
- **(f) a message whose encoded form is not JSON:** a message with a `Schema.Date` field, in flight at the cut (with
  (a)), so it reaches the log's text and the recovered step decodes it.
- **(g) a saved value that no longer fits:** the second life's program declares a state of the same name with a schema
  the saved value fails (`Schema.String` over a saved number). Its first steps do not read that state; a later one
  does. It passes the start and reaches the first read.
- **(h) two processes on one journal:** two processes, of one program and of two programs, open places on one built
  journal; one is cut and run again, the other runs on beside it.
- **(i) given values for one step alone:** a drawn set of given values, some states given and some not, a message, and
  how the step ends (well, typed error, defect).
- **(j) a lost confirmation:** a stand-in tea text journal that refuses the append carrying delivery k's
  confirmation, and nothing else, so the answer is kept and the confirmation is not.

## Laws

Every law runs in memory on every pull request. None is host-only and none is an `.integration.` test: the only
journal is memory and every stop is plain Effect (`Fiber.interrupt`, an input that ends). "Body runs" are counted by a
`Ref` outside the journal, keyed by the message's id. "Expected" is a plain fold of the messages with no tea and no
Effect, as 2126's `expected` is. J1 to J6 live in the suite, so every journal that calls it runs them.

| Law                                                                                                                                                                                                                                                                                                                                                                                    | Kind                           | Generator                                             | Plant                                                                                                                                                                                                                                                                                                                                                                              | Where                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| J1, only the unfinished step runs again: for every drawn run cut inside step k, a second life on the same opened place runs step k's body exactly once more and no earlier body again; the recovered step reads the values after step k-1; the states after it equal `expected` over steps 1 to k; the second life's stream starts with step k's output. 100 runs                      | test                           | Effect Arbitrary: (a), (f)                            | confirm a delivery when its cell is interrupted: (a) red, step k never runs again; open a fresh, empty place for each life: (a) red; fold pending messages with their Cmds on boot (run the reducer's Cmds during recovery): (a) red, step k runs twice in the second life; save the message in its plain encoded form: (f) red, the recovered step's `Date` field fails to decode | kalfa/program/src/laws/journal.ts                                                     |
| J2, a confirmed step never runs again: for every drawn run cut between steps, a second life runs no body until a new message arrives; its states equal `expected`; it emits nothing before its first new step; a typed-error step of the first life is neither run nor reported again. 100 runs                                                                                        | test                           | Effect Arbitrary: (b), (c)                            | leave a typed error unconfirmed (keep `err: []`, die for every failure): (c) red, the failed step runs and is reported again; emit outputs at the start of every life: (b) red                                                                                                                                                                                                     | kalfa/program/src/laws/journal.ts                                                     |
| J3, a defect leaves its step unconfirmed: for every drawn run whose first life ended on a defect in step k, a second life runs step k's body again before `ready`; when the defect came only on the first run, the step's writes are kept and the stream goes on; when it comes every time, the second life's stream ends with the same defect and nothing of step k is kept. 100 runs | test                           | Effect Arbitrary: (d)                                 | confirm a delivery whose cell died: (d) red, step k never runs again; report a recovered defect to `ErrorReporter` and go on: (d) red                                                                                                                                                                                                                                              | kalfa/program/src/laws/journal.ts                                                     |
| J4, a saved value that no longer fits is a defect at its first read: for every drawn run, the second life starts, every step before the first read of the changed state ends well with its outputs, and the step that first reads it ends the stream with a defect whose cause is the state's schema issue; nothing of that step is kept. 100 runs                                     | test                           | Effect Arbitrary: (g), (e)                            | decode every saved state at boot (in the log's `migrate` or the machine's `init`): (g) red, the second life fails before its first step; encode with the plain codec, not `toCodecJson`: (e) red, a `Date` read in the second life is a defect; drop the JSON codec on read only: (e) red                                                                                          | kalfa/program/src/laws/journal.ts                                                     |
| J5, places do not mix: for every drawn pair, each process's states after its own second life equal `expected` over its own messages alone, and a cut and rerun of one runs no body of the other. 100 runs                                                                                                                                                                              | test                           | Effect Arbitrary: (h)                                 | key every opened place `"journal"` in one shared tea journal: (h) red                                                                                                                                                                                                                                                                                                              | kalfa/program/src/laws/journal.ts                                                     |
| J6, a recovered step's span says so: for every drawn run cut inside step k, the second life's `program.step` span for step k carries `kalfa.program.recovered: true`, is a child of that life's `program.run` span and carries `kalfa.program.name`; no other `program.step` span, in either life, has the attribute. 100 runs                                                         | test                           | Effect Arbitrary: (a), (b)                            | set the attribute on every step: (b) red; never clear the booting flag after `ready`: (a) red, the next new step says recovered; set it from "the log had records" instead of "before ready": (b) red                                                                                                                                                                              | kalfa/program/src/laws/journal.ts                                                     |
| J7, a kept answer is kept once: on the stand-in journal, a first life whose delivery k answered but lost its confirmation; a second life runs step k's body once more, and its writes are not folded a second time (the states equal `expected`); a confirmed step before it does not run. 100 runs                                                                                    | test                           | Effect Arbitrary: (j)                                 | admit the second life's answer under a fresh id: (j) red, step k's writes land twice. tea owns the two writes, so the law is also here to show a tea bump that changes them                                                                                                                                                                                                        | kalfa/program/src/internal/recovery.test.ts                                           |
| J8, the memory journal passes the suite: `suite("memory journal", { journal: () => Journal.layerMemory })`                                                                                                                                                                                                                                                                             | test                           | through J1 to J6                                      | make `Journal.layerMemory` open tea's plain `memoryStore`: J1 to J3 red                                                                                                                                                                                                                                                                                                            | kalfa/program/src/Journal.test.ts                                                     |
| A1, one step alone equals a step in a run: for every drawn set of given values and message, `step` gives the same exit kind and the same values after (`read` of each drawn state) as `expected` folding that one message from those values; a typed error or a defect leaves `read` at the given values; a state not given reads its first value. 200 runs                            | test                           | Effect Arbitrary: (i), (e)                            | ignore the given values and start from first values: (i) red; keep a failed step's writes: (i) red; read a given `Date` without the JSON codec: (e) red                                                                                                                                                                                                                            | kalfa/program/src/ProgramTest.test.ts                                                 |
| A2, one step alone needs no journal: `step` on the `github` program runs with only `HttpClient` stubbed, under no `Journal` layer                                                                                                                                                                                                                                                      | type and test                  | none: one fixed program, the point is the requirement | require `Journal` in `step`'s type: red                                                                                                                                                                                                                                                                                                                                            | kalfa/program/src/ProgramTest.types.test.ts and kalfa/program/src/ProgramTest.test.ts |
| T1, `step` types: a message not of the program's input type does not compile; `[[Seen, "x"]]` for a number state does not compile; the result requires the step's services and no `State.Any` and no `State.Write`; a program with args requires `args`, one without refuses it; `Stepped<E>`'s `E` is the program's step errors                                                       | type                           | type                                                  | type `message` as `unknown`: the first line red; leave `R` whole: the third line red                                                                                                                                                                                                                                                                                               | kalfa/program/src/ProgramTest.types.test.ts                                           |
| R and S laws of 2126 and 2128, unchanged in meaning: the recording journal in `Program.test-support.ts` now notes each `birth` and `applied` Model the log commits, in place of each `save`                                                                                                                                                                                            | test                           | as before                                             | as before                                                                                                                                                                                                                                                                                                                                                                          | kalfa/program/src/Program.test.ts, Spans.test.ts, Stop.test.ts                        |
| P1, changed: the manifest's exports are `.`, `./test` and `./package.json`, each to a file that exists; the peers are `effect`, and `@effect/vitest` and `vitest` marked optional                                                                                                                                                                                                      | scenario: the manifest at head | scenario                                              | drop `./test`: red                                                                                                                                                                                                                                                                                                                                                                 | kalfa/program/src/Package.test.ts                                                     |
| P2, unchanged: the root exports exactly `Program`, `State` and `Journal`; `ProgramTest.ts` holds none of the engine's words                                                                                                                                                                                                                                                            | scenario: the source at head   | scenario                                              | name `LoggedStore` in `ProgramTest.ts`: red (add the file to P2's list of public files)                                                                                                                                                                                                                                                                                            | kalfa/program/src/Package.test.ts                                                     |
| P3, unchanged: tea runs unpatched                                                                                                                                                                                                                                                                                                                                                      | scenario                       | scenario                                              | as before                                                                                                                                                                                                                                                                                                                                                                          | kalfa/program/src/Package.test.ts                                                     |

## Acceptance criteria and their laws

| Criterion                                                                                                                           | Laws                          |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| The laws are one suite a journal's tests call with the journal's Layer; `Journal.layerMemory` passes it                             | J1 to J6 (the suite), J8, P1  |
| A process stopped mid-step and started again on the same journal runs only the unfinished step; nothing is run again from the start | J1, J3, J7                    |
| A step confirmed before the stop does not run again                                                                                 | J2, J1 (no earlier body runs) |
| A saved value that no longer fits its state's schema is a defect at its first read, not at start                                    | J4                            |
| A test runs one step from named state values and reads the values after it, with no stream                                          | A1, A2, T1                    |
| Spans of a recovered step go where 2126's spans go and say it was recovered                                                         | J6                            |

## What later tickets need from this

- **2135 (supervise):** restart a process with `runLife` on the place its first life opened, so a restart recovers.
  Opening a new place per restart would lose the states, against the glossary's Recovery. A deterministic defect then
  stops each life the same way (J3), which is what the restart Schedule counts.
- **2127 (Init):** with the durable log, the machine's `init` runs only on an empty log. Init as a Cmd at `birth` is a
  delivery like a step: it recovers if cut, and never runs again once confirmed. If 2127 lands first on the plain
  store, this ticket moves its Cmd onto the log.
- **2130 (delivery id):** tea now gives each step a delivery id (`deliveryIdOf` on the cell's context) and each
  admitted message an id. 2130 can read one of them rather than minting its own; that is its call.
- **2140 (ledger journal):** implement tea's text `Journal` (or `FencedJournal`) over the Ledger, build the place with
  `fromJournal`, and call `suite`. Its own law for "after the app's Layer is rebuilt" needs a key it can find again,
  which is a process name (see Findings 2).
- **2133 (quick Tool):** a step can run again after its answer was kept (J7). A tool's saved answer is what keeps its
  outside work from repeating.
- **2143 (the inbox on the ledger):** a recovered step comes from the log, not from the input. An input that sends the
  same message again after a restart makes a new step; telling a resend apart is the inbox's job.

## Files

| File                                        | Owner      | Product lines expected  | What                                                                                                 |
| ------------------------------------------- | ---------- | ----------------------- | ---------------------------------------------------------------------------------------------------- |
| kalfa/program/src/ProgramTest.ts            | build, new | 30                      | the entry: `suite`, `Subject`, `step`, `Stepped`, `Given`                                            |
| kalfa/program/src/laws/journal.ts           | laws, new  | 260 (shipped test code) | J1 to J6 in one `describe`                                                                           |
| kalfa/program/src/laws/support.ts           | laws, new  | 220 (shipped test code) | the generators (a) to (h), counting programs, cut and second life, the plain fold, the span recorder |
| kalfa/program/src/internal/alone.ts         | build, new | 60                      | one step alone over `runStep`                                                                        |
| kalfa/program/src/internal/parts.ts         | build, new | 20                      | the parts registry, moved out of `Program.ts`                                                        |
| kalfa/program/src/internal/journal.ts       | build      | 40                      | `Log` over a tea text journal, `fromJournal`, `storeFor`, `openMemory` on `memoryJournal`            |
| kalfa/program/src/internal/machine.ts       | build      | 15                      | `Dropped`, `err: [Dropped]`, JSON-form message, schemas the log takes                                |
| kalfa/program/src/internal/process.ts       | build      | 45                      | `runLife` split out, the store, the booting flag, the read after `ready`, the message's JSON form    |
| kalfa/program/src/internal/step.ts          | build      | 20                      | JSON codec on read and write, `recovered` on the span, a typed error as `Dropped`                    |
| kalfa/program/src/Program.ts                | build      | 8                       | keep the input schema in `Parts`; use `internal/parts.ts`                                            |
| kalfa/program/src/Journal.ts                | build      | 4                       | doc comment: the memory journal keeps steps for the app's life, so a second life recovers            |
| kalfa/program/package.json                  | build      | 12                      | `./test` export, optional peers                                                                      |
| kalfa/program/src/Journal.test.ts           | laws, new  | 10                      | J8                                                                                                   |
| kalfa/program/src/internal/recovery.test.ts | laws, new  | 90                      | J7 with the stand-in journal                                                                         |
| kalfa/program/src/ProgramTest.test.ts       | laws, new  | 120                     | A1, A2                                                                                               |
| kalfa/program/src/ProgramTest.types.test.ts | laws, new  | 60                      | T1, A2's type line                                                                                   |
| kalfa/program/src/Program.test-support.ts   | laws       | 20                      | the recording journal notes `commitStep`'s Models                                                    |
| kalfa/program/src/Package.test.ts           | laws       | 10                      | P1, P2's file list                                                                                   |
| kalfa/program/README.md                     | build      | 45                      | recovery, the JSON form, `@kalfa/program/test`                                                       |
| kalfa/program/GLOSSARY.md                   | build      | 6                       | Confirmed step; the Journal line                                                                     |

**Files the other lanes are likely to touch too:** `internal/process.ts` (2127, 2130, 2135), `internal/machine.ts`
(2127), `internal/step.ts` (2130), `Program.ts` (2127 adds `init`), `Program.test-support.ts` (all three),
`Package.test.ts` (2130 if it exports `Program.Step`), `README.md` and `GLOSSARY.md` (all). Everything else here is a
new file. The lane that lands second rebases; the edits here to shared files are small and listed above.

## Existing tools

- tea: `eventSourcedStore` (`@demlik/tea/persistence`), `memoryJournal` (`@demlik/tea/mem`), the Effect engine's
  `run`, `Cmd.make` with a declared `err`. No tea patch.
- Effect 4.1.3: `Schema.toCodecJson`, `Arbitrary`, `Fiber.interrupt`, `Deferred`, `Ref`, `Tracer`.
- `@effect/vitest`: `describe`, `it.effect.prop`, as the Ledger's laws use them.

## New names

For `kalfa/program/GLOSSARY.md`:

- **Confirmed step**: a step whose end the journal holds: its writes kept, or its typed error. A confirmed step never
  runs again. A step cut off, or one that ended on a defect, is not confirmed, and the next life runs it again.
  _Avoid_: committed, acked, done, settled.
- **Journal** (changed line): "memory, which is lost when the app stops" in place of "lost at a restart", since a
  restart inside one app now recovers from the memory journal.

Code names, not domain words: `runLife` (one life of a process, a pid's span in the glossary's words), `Log` (one
opened place's tea log), `Dropped` (the answer a typed error leaves on the log), `Stepped`, `Given`, `suite`, `step`.
The span attribute `kalfa.program.recovered` follows `kalfa.program.name`.

## Settings

None new. The suite's run counts are fixed in the laws, as the Ledger's `SuiteOptions` are; the lean is to take the
same `{ runs }` option so a slow journal (2140 on a real Ledger) can lower it.

## Size

About 230 product lines, 480 lines of shipped test code in `src/laws/`, and 300 lines of tests. One agent, about five
hours. The slices, in commit order, each green on its own:

1. The durable log underneath: `internal/journal.ts`, `machine.ts`, `step.ts` (JSON codec, `Dropped`), `Program.ts`
   and `internal/parts.ts` (input schema), the recording journal. Every 2126 and 2128 law stays green.
2. Recovery: `runLife`, the booting flag, the read after `ready`, the recovered span. J7 in `recovery.test.ts`.
3. The suite: `src/laws/`, `ProgramTest.ts` (`suite` only), `Journal.test.ts` (J8), `package.json`, P1 and P2.
4. One step alone: `internal/alone.ts`, `step` in `ProgramTest.ts`, A1, A2, T1.
5. README and glossary.

## What this cannot tell us

- Nothing was built or run. The tea paths were read in the installed 0.31.0 source (`boot`, `runDeliveries`,
  `settleCellExit`), not exercised. If interrupting the run's fiber confirms an in-flight delivery after all, J1 is red
  and the fix is inside `process.ts`'s scope handling, not in tea.
- `eventSourcedStore` and `memoryJournal` are tea's `experimental` tier, so a tea bump may change them. The suite is
  what would catch that.
- The suite cannot prove the Ledger journal recovers after the app's Layer is rebuilt; that needs a findable key, which
  is 2140's law.
- Akka, Temporal and Restate are cited from memory, not re-read for this plan.

## Open questions

Each has a lean; the lead can settle them. None needs the owner: nothing here is seen by a person, runs on the owner's
Mac or costs money.

1. A recovered step emits its output at the start of the next life? Lean yes, 75%.
2. Suite shaped like the Ledger's (`describe` inside, Vitest as optional peers)? Lean yes, 80%.
3. Move to tea's durable log now, over a pending marker on the plain store? Lean yes, 85%.
4. Accept tea's answer-then-confirm window (body may rerun, writes kept once)? Lean yes, 80%; the Tool tickets weigh
   `answerTo`.
5. Save states and messages in their `toCodecJson` form? Lean yes, 85%.
6. Lanes 2127, 2130, 2135 on `process.ts` and `machine.ts`: second to land rebases? Lean yes, 90%.

## Findings

1. **tea confirms a cell's answer in a second write.** In tea 0.31.0's engine loop (`runDeliveries` in the installed
   `dist/chunk-KTCPNQKB.js`), a cell's returned message is admitted with id `["answer", id, 0]` and no `answerTo`,
   and `confirmEffect(id)` is written afterwards, once the admission settles. A process that stops between the two
   reruns the cell on its next boot. The same file's `logLedger` already treats a message with `answerTo` as its
   delivery's confirmation, so one write could do both. This is within tea's stated at-least-once promise, so it is a
   question for tea, not a bug proved; J7 pins today's behavior.
2. **2140 comes before process names in the chain.** The chain comment puts 2140 (the journal on the ledger) in step
   2 and 2136 (process names) in step 3, but 2140's criteria name the stream `journal/<process name>` and a process
   started again "after the app's Layer is rebuilt", which needs a name to find its stream again. Either 2140 takes a
   key of its own until 2136, or 2136's naming part moves ahead of it.
3. **"Place" means two things.** The glossary's Place is where a process runs (a tab, a server). 2126's code and
   `Journal.ts`'s doc comment call a process's part of a journal its "place" (`class Place` in
   `kalfa/program/src/internal/journal.ts`). This plan renames the class it rewrites to `Log`; the doc comments in
   `Journal.ts` keep "place" until someone picks a word.
