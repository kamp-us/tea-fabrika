Approved by the lead agent, builds ticket 2126, @kalfa/program on one tea machine per process; body d880aaf34221
Plancheck-Version: 3

# Plan: @kalfa/program, a program with named states, run as a stream on the memory journal (ticket 2126)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2126, the first build ticket of `@kalfa/program` and the start of the
suite's longest chain (2126, 2128, 2129, 2133, 2136, 2137, 2143, 2149, then Agents). Its parent is the settled
protocol, https://github.com/kamp-us/tea-fabrika/issues/1765 (closed), with the owner's answers on its gaps from
https://github.com/kamp-us/tea-fabrika/issues/1900, the journal ruling from
https://github.com/kamp-us/tea-fabrika/issues/1783 and the named-states ruling from
https://github.com/kamp-us/tea-fabrika/issues/1813 (decision 0068). The folder `kalfa/program/` holds only
`GLOSSARY.md` on main, so no slice has landed and the whole ticket is left. It lands as one pull request.

```ts
import { Journal, Program, State } from "@kalfa/program";
// The whole idea. Every type line here was checked in a scratch probe on TypeScript 7.0.2 and Effect 4.1.3
// ("Probe run while planning"); no body was run.
import { Console, Effect, Schema, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

const Lookup = Schema.TaggedStruct("lookup", { user: Schema.String });

// Declared once, as a library would. Its type is its own requirement, as a Context.Service key's is.
const Seen = State.make("seen", { schema: Schema.Number, defaultValue: () => 0 });
// yield* Seen     : Effect<number, never, State<"seen", number>>
// Seen.set(n)     : Effect<void, never, State<"seen", number> | State.Write>
// Seen.update(f)  : Effect<void, never, State<"seen", number> | State.Write>

const github = Program.make("github").pipe(
  Program.inputs(Lookup, function* (message) {
    const res = yield* HttpClient.get(`https://api.github.com/users/${message.user}`);
    yield* Console.log(yield* res.json);
    yield* Seen.update((n) => n + 1);
  }),
);
// one step      : Effect<void, HttpClientError, HttpClient | State<"seen", number> | State.Write>
// github()      : <E2, R2>(input: Stream<Lookup, E2, R2>) => Stream<never, HttpClientError | E2, HttpClient | Journal | R2>

Stream.make(Lookup.make({ user: "octocat" })).pipe(
  github(),
  Stream.runDrain,
  Effect.provide(Journal.layerMemory),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
```

## Doubts, at the top

Each is a call this plan takes and builds on. Under 80% sure, it says what would settle it.

- **A step's typed error fails the stream in this ticket (75%).** 2126 says writes "land together when it ends well"
  and "the next step sees them only if the step ended well". 2128 is the ticket that drops the writes, reports the
  error to Effect's `ErrorReporter` and keeps the process going. Doing report-and-continue here takes 2128's work, and
  dropping the error silently would land a hole on main. So here a failed step's writes are dropped and the error ends
  the stream, in its error channel, as Effect does by default. The law for "only if it ended well" reads what the
  journal saved and what the outputs showed: neither ever holds a failed step's writes. 2128 then changes one place,
  the run loop (`## What 2128 needs from this`). What would settle it: the lead's read of the two tickets.
- **Spans: `program.run` per process, `program.step` per step, `program.outputs` per outputs run, and `program.read`,
  `program.set` and `program.update` per state call (70%).** The ticket says "each step and each exported call". A
  read is `yield* Seen`, a yield and not a call, but it runs our code each time, and decision 0063 says every step is
  traced. The cost is many small spans in a busy program. `State.make`, `Program.make`, `Program.inputs` and
  `Program.outputs` make no span: each returns a plain value, not an Effect, so there is nothing to time. What would
  settle it: the lead strikes the read span, which is one line and one assertion.
- **A step span's parent is the process's `program.run` span (75%).** tea runs each step on its own fiber, forked when
  the run boots. Effect carries the parent span in the fiber's context, so a boot inside the run span should give every
  step that parent. This is read from the docs, not run. If it does not hold, the build passes the run span to the cell
  with `Effect.withParentSpan`. Law S1 holds it either way.
- **The one type assertion is on a `Context` value, never on an Effect (75%).** A step's states leave its requirements
  the way `Effect.scoped` removes `Scope`, but a program lists no states (decision 0068), so no code can provide each
  one by key. The run provides one internal service that serves every state, and narrows the requirements with
  `Effect.provideContext` of a context typed for the step's states. The repo's tsconfig turns on Effect's
  `unsafeEffectTypeAssertion`, which refuses a cast that narrows an Effect's requirements, so no Effect, Stream or Layer
  is cast. What would settle it: the build's `pnpm typecheck`. If the check also refuses the Context cast, the build
  stops and asks; it does not switch the check off.

## What changes, in one paragraph

A new private workspace package, `@kalfa/program`, with one entry point, the root. It exports three names:
`Program` (`make`, `inputs`, `outputs`), `State` (`make`) and `Journal` (the service, with `Journal.layerMemory`).
Underneath, each process is one tea machine on tea 0.31.0's Effect engine, unpatched. Its Model is one record, a key
per state name holding that state's encoded value. A message becomes one tea message, the step runs as one tea Cmd,
and the step's writes come back as one result message. The core imports no kalfa package, no Telemetry and no Node
module, and only its `src/internal/` files import tea. Out of scope, each its own ticket: `Program.init` (2127), typed
errors that keep the process going and how a process stops (2128), the laws every journal passes, recovery and one
step run alone (2129), tools (2133, 2134), process names and the registry (2136), `Process.send` (2137), the ledger
journal (2140) and every other entry point.

## How others do it

- **Elm** (https://guide.elm-lang.org/architecture/, read from memory, not fetched): one Model, `update` returns the
  next Model and the commands to run, and `view` reads the Model and writes nothing. Here the Model is the record of
  state values, a step is a command, and outputs is the view: it reads states and cannot write them, which law T4
  makes a compile error.
- **Erlang/OTP** (`gen_server`, https://www.erlang.org/doc/apps/stdlib/gen_server.html, read from memory, not fetched):
  a process handles one message at a time, and its state is private to that process. Here the run sends tea one
  message and waits until it settles before it takes the next, and each process opens its own place in the journal,
  so one declaration used by two processes gives two values (law R4).
- **Effect** (4.1.3, read in `node_modules/effect`): a `Context.Service` class is both a value and the requirement it
  adds, and `Effect.scoped` takes `Scope` out of the requirements by providing it. `Effectable.Class` makes a custom
  value an Effect, so `yield* Seen` works on a plain declaration. `Effect.fn` takes a generator; a step does too.
  `KeyValueStore.layerMemory` is where the name `Journal.layerMemory` comes from (ruled on 1783).
- **React's `useState`** was the owner's first picture (1813). Its rule of finding a state by call order was rejected
  by decision 0068: a saved value must survive two lines being swapped, so a state is found by its name.
- **Effect's own `effect/workflow`** (`Workflow`, `Activity`, in 4.1.3) records each named step's result for one
  durable function. It has no messages, no per-process state and no view, and decisions 0005 and 0068 put tea
  underneath, so it is not used. Its `Activity` idea returns with tools in 2133.

## Searched first

- Decisions read whole: 0005, 0007, 0046, 0047, 0048, 0051, 0052, 0063, 0065 and 0068 in `.kalfa/decisions/`.
- `rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks` for "named state", "State.make",
  "journal", "layerMemory", "program.step" and "outputs": the hits are 0034 (an older use of "state"), 0052, 0065,
  0068 and the glossary map; none settles anything this plan calls open. There is no `experiments/` folder on main.
- Program's glossary, `kalfa/program/GLOSSARY.md`: Program, Process, Args, State, Input, Message, Output, Error,
  Defect, Step and Journal are used as it defines them.
- tea 0.31.0's shipped `AGENTS.md`, `docs/how-to/run-on-the-effect-engine.md`, `docs/reference/effect.md`,
  `docs/reference/mem.md` and the `Store` and `Machine` entries of `docs/reference/tea.md`. tea's source and linked
  decisions were not read, only the shipped docs and types, as on 1813.
- The sibling package `kalfa/permissions/` (its manifest, tsconfig, `Package.test.ts` and the wiring of
  https://github.com/kamp-us/tea-fabrika/pull/2313) as the model for a new package's files.
- The tickets after this one, 2127 to 2149, to draw the scope line and to say what each needs from here.

## Probe run while planning

One throwaway file in a scratch folder outside the repo, type-checked with this worktree's `tsc` (7.0.2) and Effect
4.1.3, stub bodies only. Nothing was written into the repo, installed or committed. Every case passed (`tsc` exit 0):

- The hacker's program with args infers `HttpClient | Journal` as the stream's requirements, the step's error as the
  stream's, and the outputs' struct as its element, with no annotation. Running it without the journal does not
  compile. A step's `{ args }` is typed by the args schema through `.pipe`, with no annotation.
- A no-args program's run call takes no argument; `program({})` does not compile, and destructuring `{ args }` in its
  step does not compile.
- An Effect-returning step infers the same requirements as a generator step.
- Two declarations named `"seen"`, one `number` and one `string`, in one step: the run call does not compile. One
  `Schema.Literal(1)` and one `number`: does not compile, because the state's value type is invariant. Across a step and
  the outputs: does not compile. A state whose value is the union `"a" | "b"`, alone: compiles.
- A `set` inside `Program.outputs`, and a service other than a state inside it: the `Program.outputs(...)` line does not
  compile. A second `Program.inputs` or a second `Program.outputs`: does not compile.
- `State.make` with a name typed `string`, a union of names, or a `defaultValue` of the wrong type: does not compile.
- **The type hole:** two declarations named `"seen"`, both `number`, compile. TypeScript sees them as one type, so this
  case is a defect at run time (law R2).
- Two first tries were wrong and are kept here. Effect 4 generators yield Effects directly, so the first draft's
  `YieldWrap` did not exist. And a conditional return type on `Program.outputs` (to refuse a write) broke the backward
  inference of `{ args }` through `.pipe`; a bound on what the outputs generator may yield works instead, and puts the
  error on the `Program.outputs(...)` line.

## The shape

### `State` (`kalfa/program/src/State.ts`)

```ts
// A sketch of the public types. Names are the build's to keep; the laws pin what each line must refuse.
import type { Effect, Schema, Types } from "effect";

/** One named thing a process remembers. The value is its own requirement, as a Context.Service key is. */
export interface State<Name extends string, A> extends Effect.Effect<A, never, State<Name, A>> {
  readonly name: Name;
  readonly schema: Schema.Codec<A, unknown, never, never>; // no service: a journal encodes it anywhere
  readonly defaultValue: () => A;
  readonly set: (value: A) => Effect.Effect<void, never, State<Name, A> | Write>;
  readonly update: (f: (value: A) => A) => Effect.Effect<void, never, State<Name, A> | Write>;
  readonly [StateTypeId]: {
    readonly name: Types.Invariant<Name>;
    readonly value: Types.Invariant<A>;
  };
}

/** In a write's requirements and in no read's: only a step provides it, so outputs cannot write. */
export interface Write {
  readonly [WriteTypeId]: typeof WriteTypeId;
}

/** A name must be one literal: `string`, a text pattern and a union of names are refused. */
export declare const make: <
  const Name extends string,
  S extends Schema.Codec<any, any, never, never>,
>(
  name: Literal<Name>, // resolves to `never` unless Name is one literal; built on Types.IsUnion
  options: { readonly schema: S; readonly defaultValue: () => S["Type"] },
) => State<Name, S["Type"]>;
```

- A declaration is an `Effectable.Class`, so `yield* Seen` is its read. It has no `reset` and no `delete` (law R9).
- `set` and `update` hold the new value in the running step's own buffer. A read inside the step sees the buffer
  first, then the Model. An `update` sees a `set` made earlier in the same step.
- The value's type is invariant, so `State<"seen", 1>` and `State<"seen", number>` stay two members of a union and the
  clash check sees both (law T3).

### `Program` (`kalfa/program/src/Program.ts`)

```ts
// A sketch. In and Out each carry an invariant marker, so a second inputs or outputs does not fit (law T7).
export interface Program<Name extends string, Args, In, Out, E, R> extends Pipeable {
  (
    ...args: [Args] extends [never] ? [] : [args: Args]
  ): <E2, R2>(
    input: Stream.Stream<In, E2, R2>,
  ) => Stream.Stream<Out, E | E2, Exclude<R, State.Any | State.Write> | R2 | Journal>;
}

export declare const make: {
  <const Name extends string>(name: Name): Program<Name, never, never, never, never, never>;
  <const Name extends string, A extends Schema.Top>(
    name: Name,
    options: { readonly args: A },
  ): Program<Name, A["Type"], never, never, never, never>;
};

// Two forms, as the ruling says: a generator, or a function that returns an Effect.
export declare const inputs: {
  <M extends Schema.Top, Args, Eff extends Effect.Effect<any, any, any>>(
    schema: M,
    step: (message: M["Type"], given: Given<Args>) => Generator<Eff, void, never>,
  ): <Name extends string, Out, E, R>(
    self: Program<Name, Args, never, Out, E, R>,
  ) => ClashOr<
    R | ServicesIn<Eff>,
    Program<Name, Args, M["Type"], Out, E | ErrorsIn<Eff>, R | ServicesIn<Eff>>
  >;
  <M extends Schema.Top, Args, E1, R1>(
    schema: M,
    step: (message: M["Type"], given: Given<Args>) => Effect.Effect<void, E1, R1>,
  ): <Name extends string, Out, E, R>(
    self: Program<Name, Args, never, Out, E, R>,
  ) => ClashOr<R | R1, Program<Name, Args, M["Type"], Out, E | E1, R | R1>>;
};

// Outputs only read states: the generator may yield only Effects with no error and states as their only requirement.
export declare const outputs: <
  O extends Schema.Top,
  Args,
  Eff extends Effect.Effect<any, never, State.Any>,
>(
  schema: O,
  view: (given: Given<Args>) => Generator<Eff, O["Type"], never>,
) => <Name extends string, In, E, R>(
  self: Program<Name, Args, In, never, E, R>,
) => ClashOr<R | ServicesIn<Eff>, Program<Name, Args, In, O["Type"], E, R | ServicesIn<Eff>>>;

// Not exported from the root:
type Given<Args> = [Args] extends [never] ? {} : { readonly args: Args };
// ClashOr<R, P> is P, or a StateClash<"seen"> value no run call accepts, when two State members of R share a name.
```

- The stream's error is the steps' errors and the input's errors, and nothing of tea's: tea's `Stopped` and
  `StoreFailed` become defects in this ticket (the memory journal never fails; 2140 maps a ledger failure to
  `ProgramUnavailable`).
- A program with no outputs emits nothing; its stream is `Stream<never, ...>`.
- Args are typed values and are not checked against their schema at run time in this ticket: nothing saves them yet.
  2127 (init) owns what a bad start does.

### `Journal` (`kalfa/program/src/Journal.ts`)

```ts
// A sketch. Every process opens its own place; the memory layer makes a new, empty one per open.
export class Journal extends Context.Service<
  Journal,
  {
    readonly open: Effect.Effect<Opened, never, Scope.Scope>;
  }
>()("@kalfa/program/Journal") {
  static readonly layerMemory: Layer.Layer<Journal>;
}

/** One process's place in a journal. Opaque: only this package's own code reads it, so no tea type is exported. */
export interface Opened {
  readonly [OpenedTypeId]: typeof OpenedTypeId;
}
```

- `Journal` is a plain service with no default (1783), so a program run without one does not compile (law T1).
- Inside, `Opened` holds a tea `Store` of the Model. `layerMemory` opens tea's own `memoryStore()` per open, so this
  ticket writes no Promise edge. 2129 and 2140 change what `Opened` holds (tea's logged store over a log), not its
  public shape. An adapter is an entry point of this package (decision 0048), so no outside code needs to build one.

### Underneath (`kalfa/program/src/internal/`)

```ts
// A sketch of the tea machine, one per process, built by a factory in internal/machine.ts (one machine per file).
// Model: Record<stateName, encoded value>. Each tag is made by Schema.TaggedStruct, never written by hand.
const Input = Schema.TaggedStruct("input", { message: Schema.Unknown }); // a message arrived
const Stepped = Schema.TaggedStruct("stepped", {
  writes: Schema.Record(Schema.String, Schema.Unknown),
}); // one result message
const Step = Schema.TaggedStruct("step", {
  message: Schema.Unknown,
  states: Schema.Record(Schema.String, Schema.Unknown),
}); // the Cmd

// update, the reducer form:
//   input   (model, m) => [model, [Step.make({ message: m.message, states: model })]]
//   stepped (model, m) => [{ ...model, ...m.writes }, Cmd.none]
// interpret:
//   step    (cmd) => run the program's step with cmd.message and a buffer over cmd.states;
//                    ended well -> encode each written value -> Stepped.make({ writes })
//                    failed     -> fail with StepFailed({ cause }), the whole Cause, so the run re-raises it as it was
```

- **One message at a time.** tea folds every dispatched message in order, so two inputs dispatched together would
  both start from the Model before the first step's writes. The run sends one `Input`, waits for `dispatch` to settle
  (tea's `dispatch` runs to quiescence, so the `Stepped` message has folded), runs outputs on the new Model, and only
  then takes the next message from the input stream. 1813 read that "the values a step starts with are current"; that
  holds only with this one-at-a-time loop.
- **The Cmd carries the Model it starts from**, since tea gives a cell no way to read the Model. 2129's recovery reruns
  a logged Cmd, so a rerun starts from the saved values.
- **Encoded in the Model** (settled on 1813): a write is encoded with its state's schema when the step ends well, and a
  read decodes the Model's value. A value its schema cannot encode is a defect, and the step's writes are dropped. A
  state never written reads `defaultValue()`, which is not saved until a step writes it.
- **The step's buffer** is one internal service, provided by the cell for the step and, read-only, by the run for
  outputs. It also keeps, for the whole process, which declaration object first used each name. A second, different
  declaration with a name already used is a defect at its first touch, with the message
  `program <program>: two states are named <state>`. This is the run-time half of law T3: the types cannot see two
  declarations with one name and one type, and a program lists no states (decision 0068), so the defect cannot come at
  the program's start, as the ticket's criterion first hoped. It comes at the first read or write of the second one.
- **tea's `onError`** is given a sink that turns any report into a defect of the stream. tea's default sink rethrows
  and ends the whole Node process, which a library must never do.

## One value traced

The hacker's program, one message, on `Journal.layerMemory`:

1. `github()` makes the stream. When it is pulled, the run span `program.run` starts, `Journal.open` gives a new empty
   place, and the tea machine boots with Model `{}`.
2. `Lookup.make({ user: "octocat" })` arrives. The run sends `Input.make({ message })`, and `update` answers with
   Model `{}` and one Cmd, `Step.make({ message, states: {} })`.
3. The `step` cell starts the span `program.step` and runs the author's generator. `HttpClient.get` and
   `Console.log` run as they would anywhere. `Seen.update((n) => n + 1)` makes the span `program.update`: the buffer
   has no `seen`, the Model has no `"seen"` key, so the value is `defaultValue()`, 0, and the buffer now holds 1.
4. The generator ends well. The cell encodes 1 with `Schema.Number` (1) and returns `Stepped.make({ writes: { seen: 1 } })`.
5. `update` folds it: Model `{ seen: 1 }`. tea saves it to the memory store. `dispatch` settles.
6. The program has no outputs, so nothing is emitted. The input stream ends, the scope closes, tea's run stops, and
   `program.run` ends. `Stream.runDrain` succeeds.

## Generators

`steps` in `kalfa/program/src/Program.test-support.ts` (the tests step's): a program over three declared states (a
plain number, a number kept as text by `Schema.NumberFromString`, and an integer kept by `Schema.Int`), a list of
messages, and for each message a list of operations (read, set, update) and how the step ends. A plain model in the
same file, `expected`, folds the same operations with no tea and no Effect, and the outputs must agree with it. The
classes each generator must reach:

- Within one step: (b) a step that writes a state, then reads it; (c) a step that writes one state twice; (d) a step
  that sets a state, then updates it; (l) a step that writes nothing.
- Across steps: (a) an empty input stream; (g) a state read in a step after steps that never wrote it.
- How a step ends: (e) a step that writes, then fails with a typed error; (f) a step that writes, then dies.
- What is saved: (h) a state whose encoded form differs from its value (the number kept as text); (i) a write its
  state's schema cannot encode (1.5 for the integer).
- Processes: (j) two processes of one program run side by side, their messages interleaved; (k) one declaration used
  by two different programs.
- Declarations and forms: (m) two declarations with one name and one type, both touched in one process; (n) an
  Effect-returning step in place of a generator.

## Laws

Every law runs in memory on every pull request. None is host-only and none is an `.integration.` test: the only
journal is memory. The `.types.test.ts` files run under vitest too, as in the sibling packages: each law's lines sit in
a helper, and its `it` names it.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Kind                                                                                     | Generator                                                                                   | Plant                                                                                                                                                                                                                                                                                                                                                                                              | Where                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| T1, the journal is required: the hacker stream's requirements are exactly `HttpClient \| Journal`; with `Journal.layerMemory` and a stand-in `HttpClient` provided they are `never`; running it with only `HttpClient` provided does not compile                                                                                                                                                                                                                                     | type                                                                                     | type                                                                                        | drop `\| Journal` from the run call's requirements: the "does not compile" line compiles, red                                                                                                                                                                                                                                                                                                      | kalfa/program/src/Program.types.test.ts |
| T2, a state is in each step's requirements and leaves the stream's: a step's Effect has `State<"seen", number>` and `State.Write` in its requirements, the run call's stream has neither, and the app provides nothing per state                                                                                                                                                                                                                                                     | type                                                                                     | type                                                                                        | return `R` without the `Exclude`: the stream line fails, red                                                                                                                                                                                                                                                                                                                                       | kalfa/program/src/Program.types.test.ts |
| T3, two declarations with one name and different types do not compile: `number` with `string`, `Schema.Literal(1)` with `number`, and one in a step with one in outputs; a state whose value is a union of literals compiles alone                                                                                                                                                                                                                                                   | type                                                                                     | type                                                                                        | make the value type covariant: the literal-with-number line compiles, red; delete the clash check: all three compile, red                                                                                                                                                                                                                                                                          | kalfa/program/src/Program.types.test.ts |
| T4, outputs only read states: a `set`, an `update`, another service and a typed failure inside `Program.outputs` each do not compile on that call's line; reads compile                                                                                                                                                                                                                                                                                                              | type                                                                                     | type                                                                                        | widen the outputs generator's bound to `Effect<any, any, any>`: the `set` line compiles, red                                                                                                                                                                                                                                                                                                       | kalfa/program/src/Program.types.test.ts |
| T5, args: a step and outputs get `{ args }` typed by the args schema, through `.pipe`, with no annotation; the run call takes exactly that type; a program with no args takes no argument, `program({})` does not compile, and `{ args }` in its step does not compile                                                                                                                                                                                                               | type                                                                                     | type                                                                                        | type the second value as `{ args: Args }` always: the no-args destructure compiles, red; type the run call as `(args?: Args)`: `program({})` compiles, red                                                                                                                                                                                                                                         | kalfa/program/src/Program.types.test.ts |
| T6, a declaration's types: `State.make` with a name typed `string`, a text pattern or a union does not compile; a `defaultValue` of another type does not compile; a schema that needs a service does not compile; a read is `Effect<A, never, State<N, A>>`, a write adds `State.Write`; `Seen.reset` and `Seen.delete` do not compile                                                                                                                                              | type                                                                                     | type                                                                                        | accept a plain `string` name: that line compiles, red; drop `never` from the schema's services: the service line compiles, red                                                                                                                                                                                                                                                                     | kalfa/program/src/State.types.test.ts   |
| T7, one inputs and one outputs per program: a second `Program.inputs` or a second `Program.outputs` in one pipe does not compile                                                                                                                                                                                                                                                                                                                                                     | type                                                                                     | type                                                                                        | drop the invariant markers: the second-inputs line compiles, red                                                                                                                                                                                                                                                                                                                                   | kalfa/program/src/Program.types.test.ts |
| T8, both step forms infer: a generator step and an Effect-returning step that do the same work give the same error and requirements types                                                                                                                                                                                                                                                                                                                                            | type                                                                                     | type                                                                                        | keep only the generator overload: the Effect line fails, red                                                                                                                                                                                                                                                                                                                                       | kalfa/program/src/Program.types.test.ts |
| R1, steps agree with the plain model: for every generated program, the stream emits one output after each step that ended well and none before the first, each output equals `expected`'s values after that step, a read inside a step sees that step's own writes, and when a step fails with a typed error the stream fails with exactly that error and no output and no save ever holds that step's writes. 200 runs                                                              | test                                                                                     | fc.record: a program, its messages and each step's operations and ending                    | read from the Model and not the step's buffer: (b) red; save one result message per write, keeping the first: (c) red; let `update` start from the value before the step: (d) red; save a state's default at its first read: (g) red, the save holds a name never written; skip outputs for a step with no writes: (l) red; emit an output at start: (a) red; keep a failed step's writes: (e) red | kalfa/program/src/Program.test.ts       |
| R2, defects end the process: a step that dies ends the stream with that same defect, and no output and no save holds its writes; a write its schema cannot encode ends the stream as a defect and nothing of that step is saved; a second declaration with a used name dies at its first touch with `program <program>: two states are named <state>`. 100 runs                                                                                                                      | test                                                                                     | fc.record: a program whose last step dies, fails to encode, or touches a second declaration | catch a step's defect and go on to the next message: (f) red; save the value unencoded when encoding fails: (i) red; delete the per-process name check: (m) red                                                                                                                                                                                                                                    | kalfa/program/src/Program.test.ts       |
| R3, the Model is one record of encoded values: a recording journal (test support) sees, after each step that ended well, exactly one save whose message is the result message, whose Model has one key per state written so far, each holding its schema's encoded form, and reads give back the decoded value. 200 runs                                                                                                                                                             | test                                                                                     | fc.record: a program and its messages                                                       | save decoded values: (h) red; delete the decode at read: (h) red, the read gives text; fold each write as its own message: (c) red, two saves for one step                                                                                                                                                                                                                                         | kalfa/program/src/Program.test.ts       |
| R4, each process has its own values: two processes of one program, and two programs that use one declaration, run side by side under one `Journal.layerMemory`, and each one's outputs follow `expected` for its own messages alone. 100 runs                                                                                                                                                                                                                                        | test                                                                                     | fc.record: two message lists, interleaved                                                   | keep one buffer per declaration at module level: (j) red; make the memory layer open one place for every process: (j) and (k) red                                                                                                                                                                                                                                                                  | kalfa/program/src/Program.test.ts       |
| R5, a function that returns an Effect is a step too: for every generated program, the same operations written as an Effect-returning step give the same outputs and saves as the generator step. 100 runs                                                                                                                                                                                                                                                                            | test                                                                                     | fc.record: a program and its messages                                                       | treat every step's result as a generator: (n) red                                                                                                                                                                                                                                                                                                                                                  | kalfa/program/src/Program.test.ts       |
| R6, args reach the step and outputs: for a generated args value, every step and every outputs run sees exactly that value, and a no-args program's step is called with no `args` key. 100 runs                                                                                                                                                                                                                                                                                       | test                                                                                     | fc.record: an args struct of a text and a number                                            | pass the args only to steps: the outputs line red                                                                                                                                                                                                                                                                                                                                                  | kalfa/program/src/Program.test.ts       |
| R7, several outputs are one struct: a program whose outputs are `{ seen, mode }`, read with `Stream.map((o) => o.seen)` and `Stream.changes`, gives one element each time `seen` changes and none when only `mode` does                                                                                                                                                                                                                                                              | scenario: four messages, two of which change only mode                                   | scenario: one program                                                                       | emit outputs only when the whole struct changes, by reference: the repeat line red                                                                                                                                                                                                                                                                                                                 | kalfa/program/src/Program.test.ts       |
| R8, the hacker's program runs as written: the program in the test support runs with a stand-in `HttpClient` (the canned answer for `octocat`) and Effect's `TestConsole`; it logs that answer once per message, and its file imports only `effect`, `effect/http` and `@kalfa/program` and has exactly one `Effect.provide(Journal.layerMemory)` line                                                                                                                                | vector: the user JSON GitHub's users API returns for octocat, saved from a real response | vector: the canned response                                                                 | export `Journal` from a subpath only: the import line fails, red                                                                                                                                                                                                                                                                                                                                   | kalfa/program/src/Hacker.test.ts        |
| R9, a state has no reset and no delete: a declaration's own keys are exactly `name`, `schema`, `defaultValue`, `set` and `update`                                                                                                                                                                                                                                                                                                                                                    | scenario: one declaration                                                                | scenario: the `Seen` declaration                                                            | add a `reset`: red                                                                                                                                                                                                                                                                                                                                                                                 | kalfa/program/src/Program.test.ts       |
| S1, spans: one `program.run` per process; one `program.step` per message, its parent the run span; one `program.outputs` per step that ended well, its parent the run span; one `program.read`, `program.set` or `program.update` per state call, its parent the step or outputs span it ran in; each carries `kalfa.program.name`, and a state call `kalfa.program.state`; no attribute holds a state value or a message. Read from an in-memory tracer the test provides. 100 runs | test                                                                                     | fc.record: a program and its messages                                                       | name the step span `step`: red; put the written value in an attribute: the no-value line red; start the run span after the boot: the parent line red                                                                                                                                                                                                                                               | kalfa/program/src/Spans.test.ts         |
| P1, the manifest: a private package; `effect` its one peer; `@demlik/tea` its one dependency; every version in every list is `catalog:`; the root and `./package.json` exports, each to a file that exists; no `@kalfa/` or `@kampus/` package in any list                                                                                                                                                                                                                           | scenario: the package's own manifest at head                                             | scenario: the manifest at head                                                              | pin `@demlik/tea` to `0.31.0`: red; add `@kalfa/ledger`: red; add a `./memory` export: red                                                                                                                                                                                                                                                                                                         | kalfa/program/src/Package.test.ts       |
| P2, the package shows no tea: the root exports exactly `Program`, `State` and `Journal`; `Program`'s keys are exactly `make`, `inputs` and `outputs`, `State`'s exactly `make`, and `Journal` has `layerMemory`; the public source files (`src/*.ts` that are not tests) hold none of `Machine`, `Cmd`, `Msg`, `dispatch`, `tea` or `runner`, written in pieces                                                                                                                      | scenario: the package's source at head                                                   | scenario: the source files at head                                                          | export the machine factory from the root: red; name `Cmd` in a doc comment of `Program.ts`: red                                                                                                                                                                                                                                                                                                    | kalfa/program/src/Package.test.ts       |
| P3, tea runs unpatched: `pnpm-workspace.yaml`'s `patchedDependencies` has no entry for `@demlik/tea` at the version the default catalog names                                                                                                                                                                                                                                                                                                                                        | scenario: the workspace file at head                                                     | scenario: the workspace file at head                                                        | add a `@demlik/tea@0.31.0` patch entry: red                                                                                                                                                                                                                                                                                                                                                        | kalfa/program/src/Package.test.ts       |
| L1, the core's imports: no `@kalfa/**`, `@kampus/**` or path out of the package; no `@opentelemetry/**` or `@effect/opentelemetry`; no `effect/cli`, `effect/ai` or their subpaths; no platform package and no Node module                                                                                                                                                                                                                                                           | lint                                                                                     | lint                                                                                        | import `@kalfa/ledger` in `Program.ts`: `pnpm lint` red; import `effect/cli/Command`: red; import `@effect/opentelemetry`: red                                                                                                                                                                                                                                                                     | .oxlintrc.json                          |
| L2, tea stays inside: only `src/internal/**` imports `@demlik/tea`, and only its root, `/effect` and `/mem`; `src/*.ts` import no `@demlik/**`                                                                                                                                                                                                                                                                                                                                       | lint                                                                                     | lint                                                                                        | import `@demlik/tea/effect` in `Program.ts`: `pnpm lint` red; import `@demlik/tea/react` in `internal/machine.ts`: red                                                                                                                                                                                                                                                                             | .oxlintrc.json                          |
| L3, the rank: `kalfa-program` is layer 0 and imports no part                                                                                                                                                                                                                                                                                                                                                                                                                         | test                                                                                     | scenario: the real rule file                                                                | rank it 1: red                                                                                                                                                                                                                                                                                                                                                                                     | oxlint-plugins/layers.test.ts           |

## Acceptance criteria and their laws

| Criterion                                                                                                                                                    | Laws       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| The hacker's program, in decision 0068's shape, runs with imports only from `effect` and `@kalfa/program` and one `Effect.provide(Journal.layerMemory)` line | R8, T1     |
| A program run with no journal does not compile                                                                                                               | T1         |
| Two declarations with one name in one program do not compile; else a defect, and the ticket says so                                                          | T3, R2     |
| A `set` or `update` inside outputs does not compile                                                                                                          | T4         |
| A state is in each step's requirements and leaves the stream's; the app provides nothing per state                                                           | T2         |
| A read sees the step's own writes; the next step sees them only if the step ended well                                                                       | R1, R2, R3 |
| A step takes a generator, and a function that returns an Effect also works                                                                                   | T8, R5     |
| A step and outputs get `{ args }`; a program with no args declares none                                                                                      | T5, R6     |
| Outputs are one schema and one generator that only reads; several are one struct                                                                             | T4, R7     |
| One declaration used by two processes gives each its own value                                                                                               | R4         |
| A state has no reset and no delete                                                                                                                           | T6, R9     |
| States are keys in tea's one Model, a step's writes are one result message, tea unpatched                                                                    | R3, P3     |
| No tea word, no `Machine`, no runner type, no `effect/cli`, no `effect/ai`, no storage helper exported; the core imports no kalfa package                    | P2, L1, L2 |
| Every dependency is `catalog:`                                                                                                                               | P1         |
| Spans named `program.<call>` with Effect's own calls, to the app's tracer; no Telemetry                                                                      | S1, L1     |

The ticket's criterion 3 says a clash that cannot be typed is a defect "at the program's start". It cannot be at the
start: a program lists no states. It is a defect at the first touch of the second declaration, and the pull request
body and the README say so.

## What 2128 needs from this

- **One place that decides what a failed step does:** the run loop in `Program.ts`, where a failed `dispatch` turns
  back into its Cause. Today it fails the stream with a typed error and dies with a defect. 2128 changes only the typed
  branch: report the Cause to `ErrorReporter`, keep the Model (tea never folded a `Stepped`), and take the next message.
  Then the stream's error type loses the steps' errors, and laws T1, T8 and R1's error lines change with it.
- **The whole Cause, kept:** the internal `StepFailed` carries the step's Cause untouched, so 2128 tells a typed error
  from a defect with Effect's `Cause` functions and records it on the step's span.
- **A defect already ends the process here** (law R2), with the defect's Cause. 2128's criterion for that holds from
  this ticket; 2128 adds the span record.
- **Stopping is already plain Effect:** the run lives in the stream's scope, so ending the input stream ends the run
  after its last step and interrupting the fiber stops it. No stop call is exported. tea's `disposeTimeoutMs` keeps its
  default here; whether it is a setting is 2128's call.
- For 2127 (init): the machine's `init` already takes a loaded Model, so `Program.init` becomes one more Cmd at boot.
  For 2129: the Cmd carries its starting Model, and `Opened` is the one value to swap for tea's logged store.

## Files

| File                                      | Owner | Product lines expected | What                                                                                                             |
| ----------------------------------------- | ----- | ---------------------- | ---------------------------------------------------------------------------------------------------------------- |
| kalfa/program/package.json                | build | config                 | new; peer `effect`, dependency `@demlik/tea`, dev tools, all `catalog:`                                          |
| kalfa/program/tsconfig.json               | tests | config                 | new, as Permissions' tsconfig                                                                                    |
| kalfa/program/README.md                   | build | docs                   | new; the hacker's program, states, outputs, the journal, and the clash defect                                    |
| kalfa/program/src/index.ts                | build | 10                     | the root: `Program`, `State`, `Journal`                                                                          |
| kalfa/program/src/State.ts                | build | 80                     | `State`, `Write`, `make`, the literal-name check                                                                 |
| kalfa/program/src/Program.ts              | build | 170                    | `Program`, `make`, `inputs`, `outputs`, the clash type, the run loop and its spans                               |
| kalfa/program/src/Journal.ts              | build | 35                     | `Journal`, `Opened`, `layerMemory`                                                                               |
| kalfa/program/src/internal/machine.ts     | build | 70                     | the tea machine factory: Model, the three tagged schemas, `update`                                               |
| kalfa/program/src/internal/step.ts        | build | 100                    | the step's buffer service, encode and decode, the name check, the step cell, `StepFailed`, the Context narrowing |
| kalfa/program/src/internal/journal.ts     | build | 25                     | what `Opened` holds, and the memory open                                                                         |
| kalfa/program/src/Program.types.test.ts   | tests | tests                  | T1, T2, T3, T4, T5, T7, T8                                                                                       |
| kalfa/program/src/State.types.test.ts     | tests | tests                  | T6                                                                                                               |
| kalfa/program/src/Program.test.ts         | tests | tests                  | R1 to R7, R9                                                                                                     |
| kalfa/program/src/Hacker.test.ts          | tests | tests                  | R8                                                                                                               |
| kalfa/program/src/Hacker.test-support.ts  | tests | tests                  | the hacker's program, imports as the criterion says                                                              |
| kalfa/program/src/Program.test-support.ts | tests | tests                  | `steps`, `expected`, the recording journal, the in-memory tracer, the stand-in `HttpClient` and its vector       |
| kalfa/program/src/Spans.test.ts           | tests | tests                  | S1                                                                                                               |
| kalfa/program/src/Package.test.ts         | tests | tests                  | P1, P2, P3                                                                                                       |
| kalfa/AGENTS.md                           | build | docs                   | one rank sentence: Program imports no kalfa package in this slice and ranks lowest                               |
| layer-rules.json                          | tests | config                 | the `kalfa-program` row, layer 0, and its root in the library list                                               |
| boundary-rules.json                       | tests | config                 | the `kalfa-program` library, importing nothing                                                                   |
| oxlint-plugins/layers.test.ts             | tests | tests                  | L3, the pinned rank                                                                                              |
| .oxlintrc.json                            | tests | config                 | the package's own import override (L1, L2), with tests and test support left out                                 |
| package.json                              | tests | config                 | the root's `@kalfa/program` workspace entry, as for Permissions                                                  |
| pnpm-lock.yaml                            | tests | tests                  | one `pnpm install --offline`; tea 0.31.0 is in the store already                                                 |
| pnpm-workspace.yaml                       | tests | tests                  | read by P3 only; this pull request does not change it                                                            |

`kalfa/program/GLOSSARY.md` does not change: this plan coins no domain word (`## New names`).

## Existing tools

- `kalfa/program/src/State.ts`: searched Effect 4.1.3's `Ref`, `SubscriptionRef` and `Context.Reference` (one value
  per Ref object, not per process; `Context.Reference` is where the word `defaultValue` comes from), tea 0.31.0's
  `liftSlice` (it sets one key of a Model, which a spread of the writes already does) and `kalfa/permissions/src/Model.ts`
  (its literal-name check; a kalfa package may not import it). The union test is Effect's `Types.IsUnion` and the
  invariance is `Types.Invariant`, so no type helper is hand-written. The read is `Effectable.Class`.
- `kalfa/program/src/Program.ts`: searched `kalfa/` (no program builder), tea 0.31.0's exports (`Machine.make` and
  `run` are the engine, with tea's words), Effect 4.1.3's `effect/workflow` (one durable function, no messages or
  view, see `## How others do it`) and npm for an Effect program-with-states builder (none found). It uses
  `Pipeable.pipeArguments` for `.pipe` and `Effect.fn`'s generator shape for steps.
- `kalfa/program/src/Journal.ts`: searched Effect's `KeyValueStore.layerMemory` (text keys and values, not a tea
  `Store`; it lends the name) and tea's `@demlik/tea/mem` (`memoryStore`, used inside).
- `kalfa/program/src/internal/machine.ts`: searched tea 0.31.0's `Machine.make` from `@demlik/tea/effect`, which it
  uses, and `Schema.TaggedStruct` for each tag (the `no-hand-tag` lint rule).
- `kalfa/program/src/internal/step.ts`: searched Effect's `Context`, `Effect.provideContext` and `Effect.scoped` (the
  shape copied for taking states out of the requirements), and `Effect.exit` for keeping the step's whole Cause.
- `kalfa/program/src/internal/journal.ts`: searched tea's `memoryStore`, which it wraps; no new store is written.
- `kalfa/program/src/index.ts`: searched the sibling roots; it re-exports, as `kalfa/permissions/src/index.ts` does.

## New names

- `State.make`, `State.Write`: `make` is Effect's constructor word, as in `Tool.make` (0052). `Write` is a code name
  only, the requirement only a step provides; no industry word. Not a domain word: the glossary's Step already says a
  step writes to states.
- `Opened`: one process's place in a journal, opaque. A code name, not exported from the root.
- Span names `program.run`, `program.step`, `program.outputs`, `program.read`, `program.set`, `program.update`, and
  attributes `kalfa.program.name` and `kalfa.program.state`: decision 0063's `<package>.<call>` and `kalfa.<package>.*`
  forms; OpenTelemetry has no standard attribute for a program or a state.
- Internal only, never exported: the tea tags `input`, `stepped` and `step`, the error `StepFailed`, and the step's
  buffer service.

## Settings

No new setting. The choices here (one message at a time, encode at the step's end, one place per open) are rules of the
design, not values a person would change. tea's `disposeTimeoutMs` is a limit, and it keeps tea's default in this
ticket because stopping is 2128's; 2128 asks whether it is a setting.

## What fact is lost if not recorded now

Nothing. The memory journal is lost at every restart by design. The one shape choice that would cost data later is
saving decoded values; this plan saves the encoded form from the first commit (1813), so 2140's ledger journal writes
what the Model already holds.

## Size

1. A program with named states, run as a stream on the memory journal: 490 lines.

About 490 product lines, beside config, docs and tests. I am 75% sure of the number: the types in `Program.ts` are the
part most likely to grow, as the probe's two wrong first tries showed. Steps: tests, build and review, plus one likely
send-back of the build, where the Context narrowing and the span parents are the least sure parts. Effect and type
heavy work at about $12 a step.

Estimate: 4 steps, $48

## Records

- `kalfa/program/README.md`, new: how a program, a state, outputs and the journal are written, and the clash defect.
- `kalfa/AGENTS.md`: the rank sentence.
- No decision: every choice here applies decisions 0063 and 0068 and the rulings on 1765, 1783, 1813 and 1900. The
  calls in `## Doubts, at the top` are this pull request's, and the pull request body repeats them.

## What this cannot tell us

- Nothing was run. The types were probed with stub bodies; tea's run loop, the span parents and the Context narrowing
  were read, not run.
- Whether `unsafeEffectTypeAssertion` accepts a cast of a `Context` value. If it does not, the build stops and asks.
- How a typed error behaves once 2128 keeps the process going. Here it ends the stream, which 2128 changes.
- Whether a span per state read is too many for a busy program. No program runs here long enough to tell.
- Two declarations with one name and one type are found only when both are touched, not at the start. A program that
  touches the second one only on a rare message finds it late.

## Open questions

None.

## Findings

- **The ticket's criterion 3 asks for a defect "at the program's start", which decision 0068 rules out:** a program
  lists no states, so nothing at the start knows them. Proof: decision 0068's Consequences, "A program lists no states".
  This plan puts the defect at the first touch of the second declaration and says so in `## Acceptance criteria and
  their laws`; the ticket's text could be corrected to match.
- **1813's reading that "the values a step starts with are current" needs the run to send tea one message at a
  time.** tea folds every dispatched message in order, before the commands an earlier one started have answered
  (`docs/reference/effect.md`, `dispatch` and `idle`). The plan's run loop waits on each `dispatch`; a later entry point
  that feeds tea from a ledger inbox (2143) must do the same.
