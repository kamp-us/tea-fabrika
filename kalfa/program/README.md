# @kalfa/program

A program is a named piece of work with named states, run as a stream of messages. This is the core: one process is one stream, on the
memory journal. The words are in [`GLOSSARY.md`](./GLOSSARY.md).

It imports no other package of this repository, no Node module and no telemetry. The engine under it never shows: no name of it is
exported, and only `src/internal/` imports it.

## A program, written as a person who knows Effect writes it

```ts
import { Console, Effect, Schema, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Journal, Program, State } from "@kalfa/program";

const Lookup = Schema.TaggedStruct("lookup", { user: Schema.String });

// Declared once, as a library would. Its type is its own requirement, as a Context.Service key's is.
const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

const github = Program.make("github").pipe(
  Program.inputs(Lookup, function* (message) {
    const res = yield* HttpClient.get(`https://api.github.com/users/${message.user}`);

    yield* Console.log(yield* res.json);
    yield* Seen.update((n) => n + 1);
  }),
);

Stream.make(Lookup.make({ user: "octocat" })).pipe(
  github(),
  Stream.runDrain,
  Effect.provide(Journal.layerMemory),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
```

- **`Program.make(name)`** starts a program. Give it args with `Program.make(name, { args: Schema })`: a step and the outputs are then
  handed `{ args }`, typed by the schema, and the program is called with that value. A program with no args takes none.
- **`Program.inputs(schema, step)`** says what the program reads. The step is a generator, or a function that gives an Effect. It
  runs once for each message. A program has one `inputs`.
- **`Program.outputs(schema, output)`** says what it shows: one generator that only reads states, and returns a value of the schema. Show
  several things as one struct. A `set`, an `update`, another service or a typed failure inside it does not compile. A program has one
  `outputs`. A program with none emits nothing.
- **`State.make(name, { schema, defaultValue })`** declares a state once. `yield* Seen` reads it, `Seen.set(n)` and `Seen.update(f)`
  write it. A read sees the step's own writes. The writes are kept together when the step ends well, and dropped when it fails. A state
  has no reset and no delete.
- **`Journal`** is where a process's steps are saved. It has no default, so a program run without one does not compile. This slice has
  `Journal.layerMemory`, which is lost when the process ends.

## What the run needs, and what it does not

`github()` is a function from the input stream to the output stream. Its stream needs `Journal` and whatever the steps use (here
`HttpClient`). It needs nothing per state: each state is in its step's requirements, and the run takes them out.

Each process opens its own place in the journal, so one declaration used by two processes, or by two programs, gives each its own value.
A process takes one message at a time, and each message is one step.

## Two states of one name

A program lists no states. So two declarations with one name are found at two moments:

- With **different value types**, the run call does not compile. The type names the clash.
- With the **same value type**, the types cannot tell them apart. It is a defect at the first touch of the second one, with the message
  `program <program>: two states are named <state>`. It is not found at the program's start, because nothing there knows the states.

## What a failed step does

A failed step keeps none of its writes and shows nothing. What happens next depends on how it failed:

- **A typed error** (an error in the step's type) is reported, and the process goes on. The next message starts from the values before
  the failed step. The error goes to Effect's `ErrorReporter`, so the app hears it through the reporters it provides with
  `ErrorReporter.layer`. The package has no error stream and no `errors` pipe of its own, and the stream's error is the input's alone.
- **A defect** (`Effect.die`, a throw, a write its schema cannot encode) ends the process. The stream fails with the step's own
  `Cause`, untouched, and nothing is reported. A defect beside a typed error in one `Cause` is a defect too, and that `Cause` still holds
  the step's typed error, as `Effect.orDie` leaves one beside a defect: so a `Stream.mapError` or `Stream.tapError` on the stream may see
  an error of the step's type there, though the stream's error type is the input's alone.
- **A step that interrupts itself** (an `Effect.interrupt` in its body, or a child fiber it joins that was interrupted) is a defect,
  since no type expects it. The stream ends with the defect `program <program>: a step interrupted itself`, an `Error` whose `cause` is
  the step's `Cause`.

`ErrorReporter.make` never reports one error object twice, so a step that fails twice with one shared object is reported once. That is
Effect's rule. A reporter made by hand, without `make`, hears it twice.

```ts
import { Effect, ErrorReporter, Stream } from "effect";

const reporter = ErrorReporter.make(({ error }) => console.error(error.message));

Stream.make(Lookup.make({ user: "octocat" })).pipe(
  github(),
  Stream.runDrain,
  Effect.provide(Journal.layerMemory),
  Effect.provide(ErrorReporter.layer([reporter])), // hears each typed error of github's steps, a failed request among them, once
  Effect.provide(FetchHttpClient.layer),
);
```

## How a process stops

A process has no stop call. It stops the way any Effect stream stops:

- **Gentle stop:** the input stream ends. The last step runs to its end, its output is shown, and then the run ends well.
- **Hard stop:** the fiber that runs the stream is interrupted, for example with `Fiber.interrupt`. The step in flight is interrupted at
  once, its writes are dropped, and nothing is shown or reported.
- **Time limit:** put `Effect.timeout` around the run. When it runs out, the process stops as in a hard stop, and the run fails with
  `Cause.TimeoutError`.

## Spans

Each process, step, outputs run and state call makes a span with Effect's own calls, to the app's tracer: `program.run`, `program.step`,
`program.outputs`, `program.read`, `program.set` and `program.update`. They carry `kalfa.program.name`, and a state call carries
`kalfa.program.state`. No span holds a state value or a message.
