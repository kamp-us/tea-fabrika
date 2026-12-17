# How to do outside work once with a tool

Use this when a step does work outside the process, such as posting a comment, and a step that runs again after a stop
must not do it twice. A tool keeps its answer on the journal, so the step run again gets the answer back.

## Declare the tool

Declare it once, with its schemas and its `execute`. `execute` uses your own service:

```ts
import { Journal, Program, Tool } from "@kalfa/program";
import { Context, Effect, Schema, Stream } from "effect";

class ThreadLocked extends Schema.TaggedError<ThreadLocked, { readonly brand: unique symbol }>()(
  "ThreadLocked",
  {},
) {}
const Comment = Schema.Struct({ url: Schema.String });

class Conversation extends Context.Service<
  Conversation,
  {
    readonly post: (
      thread: string,
      text: string,
      key: Tool.Key,
    ) => Effect.Effect<typeof Comment.Type, ThreadLocked>;
  }
>()("app/Conversation") {}

const PostReply = Tool.make("PostReply", {
  parameters: Schema.Struct({ thread: Schema.String, text: Schema.String }),
  success: Comment, // Schema.Void when left out
  error: ThreadLocked, // Schema.Never when left out
  execute: ({ thread, text }, key) =>
    Effect.flatMap(Effect.service(Conversation), (c) => c.post(thread, text, key)),
});
```

## Use it in a step

Yield it like any Effect:

```ts
const Ask = Schema.TaggedStruct("ask", { thread: Schema.String, text: Schema.String });

const helper = Program.make("helper").pipe(
  Program.inputs(Ask, function* (ask) {
    const comment = yield* PostReply({ thread: ask.thread, text: `on it: ${ask.text}` });
    console.log("posted", comment.url);
  }),
);

const run = Stream.make(Ask.make({ thread: "t-1", text: "deploy" })).pipe(
  helper(),
  Stream.runDrain,
  Effect.provide(Journal.layerMemory),
  Effect.provideService(Conversation, {
    post: (thread, _text, key) => Effect.succeed({ url: `https://example.com/${thread}#${key}` }),
  }),
);

Effect.runPromise(run);
```

## Pass the key on

`execute` gets the use's key, the same each time that use runs and different for every other use in the process. Hand
it to the outside service as its key for a resend, or write under it, so a resend is a resend and not a second write. It
is a Ledger entry id as it is.

## Know what is kept

- The first time a use runs, its success, or a typed error the tool lists, is kept before the use ends.
- A step run again after a stop gets each kept answer back, in order, and `execute` does not run.
- A defect or an interrupt keeps nothing, so that use runs again with the same key.
- A tool works only in a step. In an init, an output or plain code it is a defect.

## Fake it in a test

A tool has no layer of its own. Provide the service its `execute` requires, as above. See
[How to test a program](./test-a-program.md).

## See also

- [`Tool`](../reference/Tool.md).
- [About recovery and tools](../explanation/about-recovery.md).
