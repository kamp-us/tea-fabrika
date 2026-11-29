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

## What a failed step does in this slice

A step's typed error fails the stream with that error, and a defect ends it with that defect. In both, none of the step's writes is
kept or shown. Keeping the process going after a typed error is the next ticket's work, and it changes one place, the run loop.

## Spans

Each process, step, outputs run and state call makes a span with Effect's own calls, to the app's tracer: `program.run`, `program.step`,
`program.outputs`, `program.read`, `program.set` and `program.update`. They carry `kalfa.program.name`, and a state call carries
`kalfa.program.state`. No span holds a state value or a message.
