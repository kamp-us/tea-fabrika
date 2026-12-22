# How to handle a step's errors

Use this to decide what a failing step does: refuse one message and go on, or end the process. A failed step keeps none
of its writes and shows nothing, either way.

## Refuse a message with a typed error

Fail the step with an error in its type. The process goes on, and the next message starts from the values before the
failed step:

```ts
import { Journal, Program, State } from "@kalfa/program";
import { Effect, ErrorReporter, Schema, Stream } from "effect";

class TooBig extends Schema.TaggedError<TooBig, { readonly brand: unique symbol }>()("TooBig", {
  n: Schema.Finite,
}) {}

const Add = Schema.TaggedStruct("add", { n: Schema.Finite });
const Total = State.make("total", { schema: Schema.Finite, defaultValue: () => 0 });

const counter = Program.make("counter").pipe(
  Program.inputs(Add, function* ({ n }) {
    if (n > 100) return yield* new TooBig({ n });
    yield* Total.update((total) => total + n);
  }),
  Program.outputs(Schema.Finite, function* () {
    return yield* Total;
  }),
);
```

To end a program that has one answer to give when its provider refuses, ask with `Program.ask`. See
[A program that answers once](../reference/failures.md#a-program-that-answers-once).

## Hear each typed error

A step's typed error goes to Effect's `ErrorReporter`, never to the stream. Provide the reporters your app uses:

```ts
const reporter = ErrorReporter.make(({ error }) => console.error("refused:", error.name));

const run = Stream.make(Add.make({ n: 1 }), Add.make({ n: 500 }), Add.make({ n: 2 })).pipe(
  counter(),
  Stream.runCollect,
  Effect.provide(Journal.layerMemory),
  Effect.provide(ErrorReporter.layer([reporter])),
);

Effect.runPromise(run).then(console.log);
```

```text
refused: TooBig
[ 1, 3 ]
```

- The stream's error is the input's and the init's, never a step's. A `Stream.mapError` or `Stream.tapError` on the
  stream never sees a step's error.
- On the Cloudflare runner, a typed failure is also a `refused` entry on the process's output stream, naming the press
  and the error's tag.
- The reporting fiber's context holds the failed step's `Program.Step`, so a reporter can log its delivery id. Do not
  use a reporter to record which message failed: `ErrorReporter.make` hears one error object once, so a second step that
  fails with the same object is never heard.

## End the process with a defect

`Effect.die`, a throw, or a write its schema cannot encode ends the process. The stream fails with the step's reasons,
and nothing is reported. Use it for a bug, not for a message you refuse. A typed error beside a defect in one `Cause`
becomes a defect too.

To start the process again after a defect, supervise it: see [How to supervise a program](./supervise-a-program.md).

## Fail the start

An init's typed error stops the start: no step runs, and the stream fails with it. See
[Failures](../reference/failures.md#an-init).

## See also

- [Failures](../reference/failures.md): every case, and every defect the package names.
- [How a process stops](../reference/failures.md#how-a-process-stops): gentle, hard, and a time limit.
