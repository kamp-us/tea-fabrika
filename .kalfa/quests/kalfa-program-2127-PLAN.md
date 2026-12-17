# Plan: @kalfa/program, init runs once before the first message (ticket 2127)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`. It is not today's frozen version and not `next/`. The
ticket is https://github.com/kamp-us/tea-fabrika/issues/2127. Its parent is the settled protocol,
https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900 and the named-states ruling on
https://github.com/kamp-us/tea-fabrika/issues/1813 (decision 0068), which is where `Program.init` was ruled. It builds on
2126 (https://github.com/kamp-us/tea-fabrika/pull/2403), 2128 (https://github.com/kamp-us/tea-fabrika/pull/2716) and
2724 (https://github.com/kamp-us/tea-fabrika/pull/2736), all merged. Their plans are
`.kalfa/quests/kalfa-program-2126-PLAN.md`, `kalfa-program-2128-PLAN.md` and `kalfa-program-2724-PLAN.md`. It lands as
one pull request. A lane for 2129 works in the same package at the same time, so this plan keeps its change to init
and puts its laws in new files (`## Working beside 2129`).

```ts
import { Journal, Program, State } from "@kalfa/program";
// The whole idea. The types were checked in a probe against this package on main (TypeScript 7.0.2, Effect 4.1.3,
// "Probe run while planning"); no body was run.
import { Effect, Schema, Stream } from "effect";
import { HttpClient } from "effect/http";

class NoToken extends Schema.TaggedError<NoToken, { readonly brand: unique symbol }>()(
  "NoToken",
  {},
) {}
const Args = Schema.Struct({ start: Schema.Finite });
const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

const counter = Program.make("counter", { args: Args }).pipe(
  Program.init(function* ({ args }) {
    // optional; once per process, before the first message
    yield* HttpClient.HttpClient; // may use services (tools, once 2133 lands)
    if (args.start < 0) return yield* new NoToken(); // a failure stops the start
    yield* Seen.set(args.start); // may set states; the first step reads them
  }),
  Program.inputs(Schema.Finite, function* (n) {
    yield* Seen.update((s) => s + n);
  }),
  Program.outputs(Schema.Finite, function* () {
    return yield* Seen;
  }),
);
// counter({ start: 1 }) : <E2, R2>(input: Stream<number, E2, R2>) => Stream<number, E2 | NoToken, R2 | HttpClient | Journal>
//                                                                                      ^ init's typed error, and only init's

Stream.make(1, 2).pipe(
  counter({ start: 10 }),
  Stream.runCollect,
  Effect.provide(Journal.layerMemory),
);
// [11, 13]: no output after init, one after each step
```

## Doubts, at the top

None needs the owner. Each is a call this plan takes and builds on, with how sure I am.

- **D1. Init's typed error fails the stream, typed (75%).** The ticket says "the stream fails". Two readings: carry
  init's typed error in the stream's error channel, or turn it into a defect so the stream's error stays the input's
  alone. I take the first:
  - The glossary's **Defect** is "a failure no type expects". An error the init's type names is expected, so making it
    a defect contradicts the glossary.
  - OTP does the same: when `init/1` returns `{stop, Reason}`, `gen_server:start_link` returns `{error, Reason}` to the
    caller as a value, and does not crash it.
  - Effect does the same: a `Stream.unwrap` or a `Layer` whose start fails, fails typed.
  - The rule "the stream's error is the input's alone" (2128's T10) was about step errors, which are reported and not
    carried. Init has nothing to report to, since the process never goes on.

  What it costs: `Program` gets a seventh type parameter (the probe shows it works, with a default so every existing
  type line stays as it is). What would settle it: the lead's read. If the lead picks "defect", it is one `Effect.orDie`
  in the run and dropping the parameter. It also leaves a question for later: no ruled exit reason (`normal`,
  `shutdown`, `killed`, `defect`, `taken_over`) fits a typed start failure (`## Findings`).

- **D2. Init is a tea Cmd at boot, not a message the run sends (85%).** This is tea's and Elm's own way: a machine's
  `init` returns the first Model and the Cmds to start with. Read in the installed tea 0.31.0, on a logged store the
  birth record keeps those Cmds as owed and runs them again after a crash until they answer
  (`dist/chunk-KTCPNQKB.js`, lines 670 to 684). A message sent after boot would need the run to remember by hand
  whether init already ran. The 2126 plan's handoff said the same: "`Program.init` becomes one more Cmd at boot".
- **D3. No output after init (80%).** The 1813 ruling says outputs run "after each step that ended well", and init is
  not a step. 2126's law R1 says no output comes before the first step, and it stays true. The cost: a screen that
  shows a process (job 8 on https://github.com/kamp-us/tea-fabrika/issues/1707) sees init's values only after the
  first message. Changing it later is one line in the run and one law row.
- **D4. `Program.init` may sit anywhere in the pipe, once (80%).** The ruling's sketch puts it first. Allowing any
  place costs nothing and lets the tests add init to an existing test program (`stepsProgram(reads).pipe(Program.init(...))`).
  A second `Program.init` does not compile (law IT2).

## What changes, in one paragraph

`Program.init(body)` is a new pipe in `Program.ts`. Its body is a generator, or a function that gives an Effect, as
for `inputs`, and it gets `{ args }` when the program declares args. Underneath, the one tea machine gets one more
Cmd, `init`, which tea runs at birth when the program has an init and nothing was loaded. Its writes come back as one
result message and fold into the Model, as a step's do. The run waits for boot and for tea to go idle, then reads what
init left: a typed error fails the stream with init's typed errors, a defect ends it as a defect (by 2724's rule), an
init that interrupted itself is a defect, and only then does the run read the input. Its span is `program.init`,
child of `program.run`. Out of scope: recovery of an init cut by a crash on a saving journal (2129's logged store and
2140), tools inside init (2133), and exit reasons (2136).

## How others do it

- **Erlang/OTP `gen_server`** (https://www.erlang.org/doc/apps/stdlib/gen_server.html, `Module:init/1`, read from
  memory, not fetched): `init(Args)` runs in the new process before any message. `start_link` waits for it. `{ok,
  State}` starts the loop, `{stop, Reason}` makes `start_link` return `{error, Reason}` and the process exits. Here:
  init gets `{ args }`, the run waits for it before the input, and a failure stops the start (D1).
- **Elm** (`Browser.element`, `init : flags -> ( Model, Cmd Msg )`, https://guide.elm-lang.org/architecture/, read
  from memory): init gives the first Model and the commands to run. tea copies it: `Machine.make({ init: (loaded, ctx)
  => [model, cmds] })`. Here init's work is one of those commands (D2).
- **tea 0.31.0, installed** (`node_modules/@demlik/tea`, read in `dist/`):
  - `boot()` (`dist/chunk-KTCPNQKB.js`, lines 668 to 713) calls the machine's `init(loaded, ctx)` and commits its Model
    and Cmds. `commit` awaits `runCmds` (lines 422 to 430 and 636 to 658), so the init Cmd's cell has run before `ready`
    resolves. Its result message is queued behind boot, so the run must also wait for `idle()` (lines 762 to 769) before
    it reads what init left.
  - A cell of a Cmd made with `Cmd.make` that throws is caught and reported to `onError` with phase `interpret`, not
    thrown out of boot (`dist/chunk-TXKVQW22.js`, lines 59 to 83). So an init that fails reaches the run the same way a
    failed step does today: through the `failure` the `onError` sink keeps.
  - A cell whose Cause is interrupts only answers nothing (`settleCellExit`, `dist/chunk-7VSRZHJ5.js`, line 151), so
    no result message comes, and the run must not take silence for success (law I2, class (h)).
  - `CtxArg` (`dist/runtime-types-D4yGE86u.d.ts`, line 1266): `run` takes a `ctx` that `init` receives, so one machine
    serves programs with and without init.
- **Effect 4.1.3, installed:** `Effect.orDie` turns each `Fail` beside a `Die` into a `Die` (read for 2724,
  `src/internal/effect.ts`, `causeElectDefects`). `Cause.fromReasons`, `Cause.isFailReason`, `Cause.hasDies`,
  `Cause.hasFails` (`src/Cause.ts`, lines 178, 444, 915, 1023) build the typed-only Cause for D1.

## Searched first

- Decisions read whole: 0005 and 0068. 0068 lists `init`, `inputs` and `outputs`, and its "Program.make(name, { args
  })`with optional`Program.init`" is the shape here.
- `rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks` for "Program.init", "init runs" and
  "\binit\b": hits are 0005, 0068, `runbooks/write-a-next-program.md` (today's `next/` machines, tea's own `init`) and
  `patterns/effect-services-and-layers.md` (a runtime built at app start). None settles anything this plan calls open.
- The rulings on 1765, 1783, 1813 and 1900, read for init. 1813 is the one that rules it: "Init is an optional pipe,
  `Program.init`. It runs once per process before the first message, can set states and use tools, and a failure stops
  the start. This is OTP's `init/1`. A program with only first values writes none."
- Program's glossary, `kalfa/program/GLOSSARY.md`: **Init**, **Step**, **Defect**, **Error**, **Output**,
  **Recovery** are used as it defines them. **Init** already says what this ticket builds, so the glossary does not
  change.
- The package on main: `src/Program.ts`, `src/State.ts`, `src/Journal.ts`, `src/internal/{machine,process,step,
  journal}.ts`, the README, and every test file's laws and helpers (`Program.test-support.ts` in full).
- Ticket 2129 and its worktree: no commit on its branch yet, so no file of it to read.

## Probe run while planning

Two throwaway files, `src/t2127-Program.ts` (a copy of `Program.ts` with the init types below added, declare-only) and
`src/t2127-probe.ts`, type-checked with the package's own `tsc --noEmit -p .` and then deleted. Nothing was committed.
Every case passed (`tsc` exit 0):

- `{ args }` in a generator init is typed by the args schema through `.pipe`, with no annotation.
- The stream's error is exactly `NoToken` for an init that fails with it, `never` for a program with no init and for an
  init with no error. Its requirements are exactly `HttpClient | Journal`: init's service joins them, and its state and
  `State.Write` leave.
- An init that gives an Effect infers its error the same way.
- `Program.init` after `Program.inputs` compiles.
- Refused, each by an `@ts-expect-error` that stayed used: a second `Program.init`; a state named `seen` written as
  text in init and as a number in a step (the run call); destructuring `{ args }` in a no-args program's init.
- Plant tried: letting `init` take a program that already has one (`any` in place of `NoInit`) makes the
  second-init line compile, so its directive goes unused, red.

## The shape

### `Program.ts` (a sketch; the probe checked these types)

```ts
declare const NoInitTypeId: unique symbol;

/** The init slot of a program that has none. */
export interface NoInit {
  readonly [NoInitTypeId]: true;
}

/** The init slot of a program that has one, with the errors its init can fail with. */
export interface HasInit<E> {
  readonly error: Types.Covariant<E>;
}

type InitError<I> = I extends HasInit<infer E> ? E : never;

export interface Program<Name extends string, Args, In, Out, E, R, I = NoInit>
  extends Pipeable.Pipeable {
  readonly [ProgramTypeId]: {
    // ...the five markers as today, and:
    readonly init: Types.Invariant<I>; // so a program with an init does not fit where `NoInit` is asked for
  };
  (
    ...args: [Args] extends [never] ? [] : [args: Args]
  ): <E2, R2>(
    input: Stream.Stream<In, E2, R2>,
  ) => Stream.Stream<Out, E2 | InitError<I>, Exclude<R, State.Any | State.Write> | R2 | Journal>;
}

/** Declares what runs once when a process starts, before its first message. A program has at most one. */
export declare const init: {
  <Args, Eff extends Effect.Effect<any, any, any>>(
    body: (given: Given<Args>) => Generator<Eff, void, never>,
  ): <Name extends string, In, Out, E, R>(
    self: Program<Name, Args, In, Out, E, R, NoInit>,
  ) => ClashOr<
    R | ServicesIn<Eff>,
    Program<Name, Args, In, Out, E, R | ServicesIn<Eff>, HasInit<ErrorsIn<Eff>>>
  >;
  <Args, E1, R1>(
    body: (given: Given<Args>) => Effect.Effect<void, E1, R1>,
  ): <Name extends string, In, Out, E, R>(
    self: Program<Name, Args, In, Out, E, R, NoInit>,
  ) => ClashOr<R | R1, Program<Name, Args, In, Out, E, R | R1, HasInit<E1>>>;
};
// `inputs` and `outputs` gain `I` on `self` and pass it through unchanged.
```

- `NoInit` and `HasInit` are exported types only, so a reader can name a program's type. They add no runtime key: P2's
  list of `Program`'s keys becomes `init`, `inputs`, `make`, `outputs`.
- Init's requirements join the program's `R`, so the clash check sees init's states beside the steps' (law IT5), and
  the run takes them out as it does for steps.
- Init's typed errors are not in `E` (the steps' reported errors). They are only in the stream's error.
- The module doc and the README say the new rule: the stream's error is the input's and init's, and never a step's.
  Public files keep P2's rule: no `Cmd`, `Machine`, `dispatch`, `tea` or `runner` in their text.

### Underneath (`src/internal/`)

```ts
// machine.ts, a sketch
const Init = Cmd.make("init", {
  input: Schema.Struct({}),                 // init always starts from the empty Model: every state reads its first value
  ok: Schema.Struct({ writes: Model }),
  err: [],
});

export const machine = Machine.make({
  model: Model,
  msg: Input,
  cmds: [Step, Init],
  types: { ctx: { hasInit: false } as { readonly hasInit: boolean } }, // the run passes `ctx: { hasInit }`
  init: (loaded, ctx) => [loaded ?? {}, loaded === null && ctx.hasInit ? [Init({})] : []],
  update: {
    input: ...,                                            // as today
    step_ok: ...,                                          // as today
    step_err: ...,                                         // as today
    init_ok: (model, m) => [{ ...model, ...m.value.writes }, []],
    init_err: (model) => [model, []],                      // never arrives: init declares no failure
  },
});
```

- **Only a program with an init gets the Cmd.** A program without one boots exactly as today, so 2126's and 2128's
  laws hold unchanged (law IS1's no-init line). The build may make the machine per program with a factory in place of
  `ctx`, if `ctx`'s types fight it; the law is the same.
- **`loaded === null` gates it.** On the memory journal every open is empty, so init always runs. On a journal that
  loads a saved Model, a process that is recovered does not run init again: the glossary's **Recovery** says "Nothing
  is replayed from the start". An init cut by a crash is rerun by tea's logged store from the birth record (D2); that
  is 2129's to prove (`## What 2129 needs from this`).
- **The cell** reuses `runStep` from `step.ts`: a buffer over the empty Model, the body run with `{ args }` or `{}`,
  the writes encoded at the end, every failure kept whole in `StepFailed`. `runStep` takes the span name, `program.step`
  or `program.init`, as one more argument. The name check (`Names`) is the process's one, so init and the steps share
  it: a second declaration with a used name is the same defect wherever it is touched.
- **The run** (`process.ts`), after `booting.ready`:

```ts
// a sketch
const live = yield * booting.ready.pipe(Effect.orDie);
yield * live.idle(); // the init cell has run at boot; its result message folds here
const cause = failure;
failure = undefined;
if (cause !== undefined) {
  return Stream.fromEffect(stopStart(parts.name, cause)); // never reads the input
}
// ...the input loop, as today

/** What a failed init does: the start stops, and the stream ends. Nothing is reported: the error is carried. */
const stopStart = (program: string, cause: Cause.Cause<unknown>): Effect.Effect<never, unknown> => {
  if (Cause.hasDies(cause)) return Effect.orDie(Effect.failCause(cause)); // 2724's rule
  if (Cause.hasFails(cause))
    return Effect.failCause(Cause.fromReasons(cause.reasons.filter(Cause.isFailReason)));
  return Effect.die(new Error(`program ${program}: init interrupted itself`, { cause }));
};
```

- A typed error beside an interrupt keeps only the typed errors, in order, as 2128's D2 sorts a Cause: an interrupt
  beside a typed error does not change its class.
- A hard stop during init (the fiber interrupted while `idle` waits) closes the scope, and tea interrupts the cell.
  Its Cause is interrupts only, so tea reports nothing and `failure` stays empty. The stream ends interrupted, no step
  runs, and nothing is reported (law I6).
- `Parts` gains `init: ((given: object) => Effect.Effect<unknown, unknown, unknown>) | undefined`, and `make` sets it
  to `undefined`. `init` wraps a generator with `Effect.gen` as `inputs` does.

## One value traced

`counter({ start: 10 })` on `Stream.make(1, 2)` with `Journal.layerMemory`:

1. The stream is pulled. `program.run` starts, `Journal.open` gives an empty place, and the run boots the machine with
   `ctx: { hasInit: true }`.
2. tea calls `init(null, ctx)`: Model `{}` and one Cmd, `Init({})`. It saves `{}`, then runs the `init` cell.
3. The cell starts `program.init` and runs the body with `{ args: { start: 10 } }`. `HttpClient.HttpClient` is read.
   `Seen.set(10)` makes `program.set`, and the buffer holds 10. The body ends well. The cell encodes 10 and answers
   `{ writes: { seen: 10 } }`.
4. Boot ends, so `ready` succeeds. `idle()` waits while tea folds `init_ok`: Model `{ seen: 10 }`, saved. `failure` is
   empty, so the run reads the input. No output is shown yet (D3).
5. Message 1: one step from `{ seen: 10 }`. `Seen.update` gives 11. Outputs show 11. Message 2: 13.
6. The input ends, `program.run` ends, and `Stream.runCollect` gives `[11, 13]`.

With `{ start: -1 }`: step 3 fails with `NoToken`, the cell dies with `StepFailed`, tea reports it, the sink keeps
its Cause, no `init_ok` comes, and the Model stays `{}`. At step 4 `stopStart` sees a `Fail`, and the stream fails with
`NoToken`. The input is never read, and no reporter hears anything.

## Generators

Init's laws reuse the step generator in `Program.test-support.ts`: an init is one more `Go` (its operations and its
ending), run by the same `operate`, before the generated messages. So every class below is a `Go` ending or operation
the step laws already draw, applied to init:

- How init writes: (a) an init that writes nothing; (b) one that writes a state, then reads it; (c) one that sets a
  state, then updates it; (d) a step that reads a state init wrote, and one init never wrote.
- How the input looks: (k) an empty input stream.
- How init ends: (e) a typed error, after writes (`fail`, `failAndInterrupt`); (f) a defect (`die`); (g) a write its
  schema cannot encode (1.5 to the integer state); (h) an init that interrupts itself (`interrupt`,
  `childInterrupted`); (i) a second declaration with a used name (`twin`), touched in init, or in init and then a step;
  (o) a throw before the body gives its Effect (`throw`, function form); (r) a typed error beside a defect
  (`failAndDie`, `failInterruptAndDie`, `failFailAndDie`); (w) an init that waits for a stop from outside (`wait`).
- Processes and forms: (l) two processes of one program, each with its own args, side by side; (m) an init that gives
  an Effect in place of a generator; (n) args, a drawn struct, and a no-args program; (p) a program with no init.

## Laws

Every law runs in memory on every pull request. None is host-only. Type laws sit in `Init.types.test.ts` in the form
of `Program.types.test.ts` (each refusal one line, its `@ts-expect-error` above it, inside a thunk never called).

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Kind                                           | Generator                                                                              | Plant                                                                                                                                                                                                                                                                                                                                                                                          | Where                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| IT1, args: init gets `{ args }` typed by the args schema through `.pipe`, with no annotation; destructuring `{ args }` in a no-args program's init does not compile                                                                                                                                                                                                                                                                                                                                                                                                            | type                                           | type                                                                                   | type init's given as `{ args: Args }` always: the no-args line compiles, red                                                                                                                                                                                                                                                                                                                   | kalfa/program/src/Init.types.test.ts |
| IT2, once: a second `Program.init`, before or after `inputs`, does not compile; one init after `inputs` compiles                                                                                                                                                                                                                                                                                                                                                                                                                                                               | type                                           | type                                                                                   | take `any` init slot on `self` in place of `NoInit`: the second-init line compiles, red (seen in the probe)                                                                                                                                                                                                                                                                                    | kalfa/program/src/Init.types.test.ts |
| IT3, init's typed error is the stream's: an init failing with `NoToken` gives a stream whose error is `E2 \| NoToken`; an init with no error and a program with no init give `E2` alone; the program's step error parameter does not hold `NoToken`                                                                                                                                                                                                                                                                                                                            | type                                           | type                                                                                   | drop `InitError<I>` from the run call: the `NoToken` line red; add init's error to `E`: the step-error line red                                                                                                                                                                                                                                                                                | kalfa/program/src/Init.types.test.ts |
| IT4, init's needs: init's services are in the stream's requirements, and its states and `State.Write` are not                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | type                                           | type                                                                                   | leave init's `R` out of the program's: the `HttpClient` line red                                                                                                                                                                                                                                                                                                                               | kalfa/program/src/Init.types.test.ts |
| IT5, a clash across init and a step: a state named `seen`, text in init and a number in a step, makes the run call not compile                                                                                                                                                                                                                                                                                                                                                                                                                                                 | type                                           | type                                                                                   | leave init's `R` out of `ClashOr`: the line compiles, red                                                                                                                                                                                                                                                                                                                                      | kalfa/program/src/Init.types.test.ts |
| IT6, both init forms infer: a generator init and an Effect-returning init that do the same work give the same stream error and requirements                                                                                                                                                                                                                                                                                                                                                                                                                                    | type                                           | type                                                                                   | keep only the generator overload: the Effect line fails, red                                                                                                                                                                                                                                                                                                                                   | kalfa/program/src/Init.types.test.ts |
| I1, init runs once, first, and its writes are what the first step reads: for every drawn init that ends well and every drawn message list, the init body runs exactly once, before the first step; a read inside init sees init's own writes; the outputs equal `expected` over `[init, ...messages]` with its first output dropped; no output comes before the first step; when init wrote, the first save after the empty Model holds its writes, encoded, and comes before any step's save; with an empty input, init still runs once and nothing is shown. 200 runs        | test                                           | (a) (b) (c) (d) (k)                                                                    | send the init Cmd on every `input` message: the once line red at (d); read the Model and not the buffer inside init: (b) red; let `update` in init start from the first value: (c) red; emit outputs after init: the none-before line red; boot init only when a message arrives: (k) red                                                                                                      | kalfa/program/src/Init.test.ts       |
| I2, a failed init stops the start: no step body runs (its counter stays 0), no output is shown, no save after the empty Model, and the reporter hears nothing; a typed error fails the stream with exactly init's typed errors, in order, and no interrupt; a defect, an encode failure, a clash, a throw before the Effect, and a typed error beside a defect end it as defects, each `Fail` turned into a `Die` with its value; an init that interrupts itself ends it with the defect `program <program>: init interrupted itself`, whose `cause` is init's Cause. 200 runs | test                                           | (e) (f) (g) (h) (i) (o) (r)                                                            | report init's typed error and read the input: (e) red; fail with the whole Cause, interrupt included: (e) `failAndInterrupt` red; skip `orDie` for a defect: (r) red; read `failure` before `idle()`: (e) red when the result is still queued; take an interrupt-only init as success: (h) red; give init a name check of its own: (i) red when the twin is touched in init and then in a step | kalfa/program/src/Init.test.ts       |
| I3, each process runs its own init: two processes of one program, drawn args each, side by side under one `Journal.layerMemory`: each init runs once with its own args, and each one's outputs follow `expected` for its own init and messages. 100 runs                                                                                                                                                                                                                                                                                                                       | test                                           | (l)                                                                                    | keep a ran-init flag at module level: the second process's init does not run, red                                                                                                                                                                                                                                                                                                              | kalfa/program/src/Init.test.ts       |
| I4, an init that gives an Effect is an init too: the same operations written as a function form give the same outputs, saves and exit as the generator form. 100 runs                                                                                                                                                                                                                                                                                                                                                                                                          | test                                           | (m)                                                                                    | treat every init body as a generator: (m) red                                                                                                                                                                                                                                                                                                                                                  | kalfa/program/src/Init.test.ts       |
| I5, args reach init: for drawn args, init sees exactly that value; a no-args program's init is called with no `args` key. 100 runs                                                                                                                                                                                                                                                                                                                                                                                                                                             | test                                           | (n)                                                                                    | pass `{}` to init always: the args line red                                                                                                                                                                                                                                                                                                                                                    | kalfa/program/src/Init.test.ts       |
| I6, a hard stop during init: an init that writes and then waits; the fiber is interrupted once it waits: the run's exit is interrupted, no step runs, no output, no save after the empty Model, the reporter hears nothing, and init's own `onInterrupt` ran                                                                                                                                                                                                                                                                                                                   | scenario: one waiting init, one message queued | (w), as a scenario: the stop must land while init waits, and one timing case covers it | treat an interrupted init as done and read the input: the no-step line red                                                                                                                                                                                                                                                                                                                     | kalfa/program/src/Init.test.ts       |
| IS1, init's span: a program with init makes one `program.init` per process, its parent `program.run`, ending before the first `program.step` starts; each state call inside init has `program.init` as its parent; it carries `kalfa.program.name` and no value; a failed init's span ends failed; a program with no init makes no `program.init`. Read from the in-memory tracer (`tracing`). 100 runs                                                                                                                                                                        | test                                           | (a) (b) (e) (p)                                                                        | name the span `init`: red; run the body outside the span: the state-call parent line red; send the init Cmd for every program: the no-init line red at (p)                                                                                                                                                                                                                                     | kalfa/program/src/Init.test.ts       |
| P2, changed: `Program`'s keys are exactly `init`, `inputs`, `make` and `outputs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | scenario: the root at head                     | scenario: the source at head                                                           | drop the `init` export: red                                                                                                                                                                                                                                                                                                                                                                    | kalfa/program/src/Package.test.ts    |

2126's and 2128's laws stay as they are: a program with no init boots exactly as before. T10 in
`Program.types.test.ts` ("the stream's error is the input's alone") still holds for its program, which has no init.

## Acceptance criteria and their laws

| Criterion                                                                           | Laws                                                                     |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Init runs once, before the first step, and its writes are what the first step reads | I1, I3, IS1                                                              |
| A failure in init stops the start: no step runs and the stream fails                | I2, I6, IT3                                                              |
| A program without `Program.init` starts from each state's `defaultValue`            | I1 (d), IS1 (p), and 2126's R1 unchanged                                 |
| Init's span is named `program.init` and goes where #2126's spans go                 | IS1                                                                      |
| (Ticket text) It gets `{ args }`, can set states and use tools                      | IT1, I5, I1, IT4 (tools: services in general; a `Tool` itself is 2133's) |

## Working beside 2129

The 2129 lane (the laws every journal passes, recovery, one step run alone) works in `kalfa/program` now and had no
commit when this was written. To keep the merge small:

- All new laws go in new files: `Init.test.ts`, `Init.types.test.ts`, `Init.test-support.ts`.
- `Program.test-support.ts` changes by two words: `export` on `operate` and on `throwBefore`. Nothing else in it.
- The likely overlaps are `internal/machine.ts` (one Cmd, two update rows, `ctx`), `internal/process.ts` (`Parts.init`,
  the `ctx` and the wait after `ready`), `internal/step.ts` (`runStep`'s span name), `Package.test.ts` (P2's key
  list), `src/index.ts`'s module doc and the README. Each is a few lines. Whichever lands second rebases.

## What 2129 needs from this

- **Init is a birth Cmd.** On tea's logged store the birth record keeps it owed, so an init cut by a crash runs again,
  and a confirmed init never does. 2129's recovery laws should draw an init among the steps they cut.
- **Init runs only when nothing was loaded** (`loaded === null`). A journal that reopens a place must load its Model,
  or init runs again over saved states. On a snapshot store an init cut after the birth save is lost, since the birth
  save holds `{}` and no owed Cmd; that is why 2129 needs the logged store and not a snapshot.
- **One step run alone** has no init: it starts from the states the test names.

For 2133 (tools): init runs in a tea cell like a step, so whatever a `Tool` reads from the step (its key) must be
provided to the init cell too.

## Files

| File                                      | Owner | Product lines expected | What                                                                                                                   |
| ----------------------------------------- | ----- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| kalfa/program/src/Program.ts              | build | 55                     | `init`, `NoInit`, `HasInit`, `InitError`, the seventh parameter on `Program`, `inputs` and `outputs`; module doc       |
| kalfa/program/src/internal/machine.ts     | build | 15                     | the `init` Cmd, `ctx`, `init_ok` and `init_err`                                                                        |
| kalfa/program/src/internal/process.ts     | build | 35                     | `Parts.init`, `ctx: { hasInit }`, the `init` cell, `idle()` after `ready`, `stopStart`                                 |
| kalfa/program/src/internal/step.ts        | build | 5                      | `runStep` takes its span name                                                                                          |
| kalfa/program/src/index.ts                | build | 2                      | the module doc no longer says init comes later                                                                         |
| kalfa/program/README.md                   | build | docs                   | a section on `Program.init`: once, first, `{ args }`, what a failure does, no output after it; the stream's error line |
| kalfa/program/src/Init.types.test.ts      | tests | tests                  | IT1 to IT6                                                                                                             |
| kalfa/program/src/Init.test.ts            | tests | tests                  | I1 to I6, IS1                                                                                                          |
| kalfa/program/src/Init.test-support.ts    | tests | tests                  | the init draw (one `Go` plus args), `initProgram` over `stepsProgram` and `effectProgram`, a run counter per body      |
| kalfa/program/src/Program.test-support.ts | tests | tests                  | `export` on `operate` and `throwBefore` only                                                                           |
| kalfa/program/src/Package.test.ts         | tests | tests                  | P2's key list gains `init`                                                                                             |

`kalfa/program/GLOSSARY.md` does not change: **Init** already says this.

## Existing tools

- `Program.init`: searched the package (the `inputs` combinator, copied: two overloads, `Effect.gen` for a
  generator), tea 0.31.0 (`Machine.make`'s `init` and `ctx`, used), and Effect 4.1.3 (`Layer.effect` and
  `Stream.unwrap` are the start-then-run shape; neither keeps states or writes a journal, so neither replaces a Cmd).
- `stopStart`: Effect's `Effect.orDie`, `Cause.fromReasons`, `Cause.isFailReason`, `Cause.hasDies`, `Cause.hasFails`.
  It sits beside `classify` and does not share it: `classify` reports a typed error and goes on, which init must not do.
- The init cell: `runStep`, reused with one more argument. No new buffer.
- Tests: `operate`, `stepsProgram`, `effectProgram`, `expected`, `recording`, `hearing`, `reasons`, `tracing`,
  `holding` and `SEED` from `Program.test-support.ts`.

## New names

- `Program.init`: the ruling's name (1813, decision 0068).
- `NoInit`, `HasInit`: code names for the init slot of a program's type, not domain words. They say whether a program
  has an init, in plain words.
- `program.init`: the span, by decision 0063's `<package>.<call>` form and the ticket.
- Internal only: the tea Cmd `init`, its messages `init_ok` and `init_err`, and `stopStart`.

## Settings

No new setting. The run waits for tea's `idle()`, whose cap is tea's and not ours. Once, first, and no output after
init are rules of the design, not limits a person would change.

## What fact is lost if not recorded now

Nothing. The memory journal keeps nothing past the process. On a saving journal, init's writes are saved as one result
message, the same as a step's, so 2140 writes what the Model already holds.

## Size

1. `Program.init`, its cell at boot, the stopped start and its span: about 115 product lines, beside the README and
   tests.

I am 80% sure of the number; the types were probed, so the run's wait and `stopStart` are the parts most likely to
grow. Steps: laws and build, review, and one likely fix round, about $12 a step for Effect and type work.

Estimate: 3 steps, $36

## Records

- `kalfa/program/README.md`: the `Program.init` section, and "the stream's error is the input's and init's".
- No decision: every choice applies 0068, the 1813 ruling and OTP's `init/1`. D1 to D4 go in the pull request body.

## What this cannot tell us

- Nothing was run. The types were probed; tea's boot order (`ready`, then the result message, then `idle`) was read
  in its built code, not run.
- Whether `ctx` on tea's Effect `run` types cleanly for this machine. If not, a machine per program does the same job.
- How a typed init failure reads as an exit reason once 2136 maps a stream's end to one. No ruled reason fits it.
- Recovery of an init cut by a crash is read from tea's logged-store code; 2129 proves it.

## Open questions

None for the owner. D1 is the one a lead may want to read twice: typed (75%), with the defect form as a one-line
change.

## Findings

- **No ruled exit reason fits a typed init failure.** The glossary's **Exit reason** lists `normal`, `shutdown`,
  `killed`, `defect` and `taken_over`. An init that fails with a typed error (D1) is none of them: it was not stopped,
  and the glossary's **Defect** excludes a failure a type expects. OTP exits with the init's own `Reason`. 2136, which
  maps a stream's end to an exit reason, will meet it; it is a question for that ticket, not a fix here.
- **The glossary's Journal line contradicts the 1765 ruling's first answer and matches the later one.** The glossary
  says "Nothing is picked by default", and `Journal.ts` has no default; the 1765 resolution still reads "The journal
  defaults to memory through `Context.Reference`". 1783 later ruled it a plain service, and the code follows 1783.
  Proof: `kalfa/program/GLOSSARY.md` (**Journal**), `kalfa/program/src/Journal.ts` module doc, and the first answers
  comment on https://github.com/kamp-us/tea-fabrika/issues/1765. A note on 1765 pointing at 1783 would stop the next
  reader from tripping on it.
