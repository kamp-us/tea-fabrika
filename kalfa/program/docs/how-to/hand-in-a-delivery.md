# How to hand in a message with its delivery id and metadata

Use this when the code that feeds a process reads an inbox: hand each entry in with its own id, so the step's delivery
id is the entry's id, and with metadata other packages fill, such as who sent it.

## Hand it in with `deliver`

```ts
import { Journal, Program } from "@kalfa/program";
import { Effect, Schema, Stream } from "effect";

const Refresh = Schema.TaggedStruct("refresh", {});

const board = Program.make("board").pipe(
  Program.inputs(Refresh, function* () {
    const step = yield* Program.Step;
    console.log(step.id, step.metadata);
  }),
);

const run = Stream.make(
  Program.deliver(Refresh.make({}), {
    id: Program.DeliveryId.make("press-7f3a"),
    metadata: { identity: { by: "ada" } },
  }),
  Refresh.make({}),
).pipe(board(), Stream.runDrain, Effect.provide(Journal.layerMemory));

Effect.runPromise(run);
```

```text
press-7f3a { identity: { by: 'ada' } }
```

The second, plain message prints a new random UUID and `{}`.

- The input stream takes plain messages and deliveries, mixed.
- Leave out `id` and the message gets a new one when it arrives. Leave out `metadata` and it is `{}`.
- A delivery id is 1 to 255 letters, digits, `-`, `_`, `.` and `:`, the Ledger entry id's shape, so an inbox entry id
  is one as it is.

## Read it in a step

`yield* Program.Step` gives `{ id, metadata }`. Only a step can read it: an output cannot, and an init that reads it
leaves `Program.Step` in the run's requirements, so the run does not compile.

- A step that runs again reads the id and metadata its first run read.
- The program reads none of the metadata and puts none of it on a span.
- Two deliveries with one id are two steps. Telling a resend apart is the inbox reader's job.

## See also

- [`deliver` and `Step`](../reference/Program.md#step).
