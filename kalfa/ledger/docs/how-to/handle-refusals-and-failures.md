# How to handle refusals and failures

Use this when your package calls the Ledger and must give its own callers errors of its own. The Ledger answers with
two unions: `Refusal`, it will not keep this entry, and `Failure`, it could not answer. Wrap each once.

## Wrap each union as your own error

Hold the Ledger's error as a field, and make it the `cause`, so a printed error and a failed span name it:

```ts
import { EntryId, Failure, Ledger, Refusal, StorageFailed } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Console, Effect, Redacted, Schema } from "effect";

class ChatRefused extends Schema.TaggedError<ChatRefused>()("ChatRefused", { reason: Refusal }) {
  override readonly cause = this.reason;
}

class ChatUnavailable extends Schema.TaggedError<ChatUnavailable>()("ChatUnavailable", {
  reason: Failure,
}) {
  override readonly cause = this.reason;
}

const post = (id: string, text: string) =>
  Effect.gen(function* () {
    const ledger = yield* Ledger;

    return yield* ledger.append("chat/general", EntryId.make(id), { type: "Posted", body: text });
  }).pipe(
    Effect.catchTags({
      BadEntry: (reason) => Effect.fail(new ChatRefused({ reason })),
      IdReused: (reason) => Effect.fail(new ChatRefused({ reason })),
      TooBig: (reason) => Effect.fail(new ChatRefused({ reason })),
      AdmissionRefused: (reason) => Effect.fail(new ChatRefused({ reason })),
      RevisionConflict: (reason) => Effect.fail(new ChatRefused({ reason })),
      Unreachable: (reason) => Effect.fail(new ChatUnavailable({ reason })),
      BadRow: (reason) => Effect.fail(new ChatUnavailable({ reason })),
      StorageFailed: (reason) => Effect.fail(new ChatUnavailable({ reason })),
    }),
  );
```

Your package needs no list of the Ledger's errors of its own: the unions are the list, and a new refusal joins
`Refusal` in the Ledger, not in your code.

- Send a refused entry again only after you change it, or after you read again for a `RevisionConflict`. Unchanged, it
  gets the same refusal.
- Send an entry again after a failure, with the same id. See
  [How to append with an expected revision](./append-with-an-expected-revision.md#send-again-after-a-lost-answer).

## Tell the caller what went wrong

A refusal holds no body and no metadata, so it is safe to show:

```ts
const program = Effect.gen(function* () {
  yield* post("m1", "hello");

  const refused = yield* Effect.flip(post("m1", "hello again"));
  yield* Console.log(refused._tag, refused.reason._tag);
}).pipe(Effect.provide(MemoryLedger.layer()));

Effect.runPromise(program);
```

```text
ChatRefused IdReused
```

## Read a hidden cause on purpose

A failure's `cause` is a `Redacted`: no log, span or JSON shows it, since a driver's error can quote a row. When you
must see it, such as in a debugging session on your own machine, read it on purpose:

```ts
const failed = new StorageFailed({ cause: Redacted.make(new Error("disk full")) });

const inspect = Console.log(String(failed.cause), Redacted.value(failed.cause));
```

`String(failed.cause)` is `<redacted>`. `Redacted.value(failed.cause)` is the thrown value itself. A failure that crossed
a wire holds an empty cause: only the process where it happened ever had the value.

## See also

- [About the log](../explanation/about-the-log.md#a-refusal-is-not-a-failure): why the two unions differ.
- [Errors](../reference/errors.md): every error and its fields.
