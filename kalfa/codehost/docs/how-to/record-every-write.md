# How to record every write your program makes

The package records nothing. Every write goes through its kind's writer, so to record writes, provide each writer
wrapped over the host's own. Your program cannot write around it: the package exports no way to make a writer.

```ts
import { CodeHost } from "@kalfa/codehost";
import { Effect, Exit, Layer } from "effect";

// Your own record, for example a log, a table or a ledger.
const record = (name: string, attributes: object, outcome: object) =>
  Effect.log(name, attributes, outcome);

const recordingComments = Layer.effect(
  CodeHost.CommentWriter,
  Effect.gen(function* () {
    const inner = yield* CodeHost.CommentWriter;
    return {
      write: (write) =>
        inner
          .write(write)
          .pipe(
            Effect.onExit((exit) =>
              record(
                write.name,
                write.attributes,
                Exit.isSuccess(exit) ? write.answered(exit.value) : { failed: true },
              ),
            ),
          ),
    };
  }),
);

// Give the recorder the host's writer, and your program the recorder. `hostLayer` is your host's layer, such as
// `CodeHostGitHub.layer(settings)`.
const comments = recordingComments.pipe(Layer.provide(hostLayer));
```

- `write.name` is the kind, such as `"comment"`. `write.attributes` says what was asked and `write.answered(answer)`
  what came back. None holds a path, a message, comment text, a check name or file content, so all three are safe to
  keep.
- A write is frozen when it is made, so a record says what the host was asked, whatever a program does to the write
  after.
- An error is a Schema value: its `_tag` and fields record as they are, and a hidden cause encodes as `"<redacted>"`.
- Wrap each kind your program uses the same way: `CommitWriter`, `CommentWriter`, `OpenWriter`, `CloseWriter`,
  `CloseNoteWriter`, `PostCheckWriter`, `QueueWriter` and `WithdrawWriter`.

Run only code you trust on the context that holds the recorders.
[About the context](../explanation/about-the-context.md) says why.
