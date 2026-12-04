# How to append with an expected revision

Use this when a writer must append only if the stream still holds what it read: take over a program only if no one
else did, pick a build only if none was picked. You read the stream, decide, then append once with the head you read
as `expectedRevision`. If someone appended in between, the append fails `RevisionConflict`, and you read and decide
again.

The code asks for the `RemoteLedger`, so it runs the same on every provider, the stub on Cloudflare included.

## Read the stream and its head

The head revision is the last entry's revision, or `0` for an empty stream:

```ts
import { Console, Effect, Stream } from "effect";
import { EntryId, RemoteLedger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";

const FOUNDERS = "project/p1/founders";

const readFounders = Effect.gen(function* () {
  const ledger = yield* RemoteLedger;
  const entries = yield* Stream.runCollect(ledger.read(FOUNDERS, Revision.make(0)));
  const head = entries.at(-1)?.revision ?? Revision.make(0);

  return { entries, head };
});
```

For a long stream, keep the entries you already read and read only after the last revision you saw. See
[How to read a stream](./read-a-stream.md).

## Decide, append, and retry on a conflict

Put the read inside the effect you retry, so each try reads again:

```ts
const found = (person: string) =>
  Effect.gen(function* () {
    const ledger = yield* RemoteLedger;
    const { entries, head } = yield* readFounders;

    yield* Effect.sleep("10 millis"); // the decision takes a moment, and another writer may append meanwhile

    if (entries.length > 0) {
      return `${person}: ${String(entries[0]?.body)} was first`;
    }

    yield* ledger.append(
      FOUNDERS,
      EntryId.make(`founder-${person}`),
      { type: "Founded", body: person },
      { expectedRevision: head },
    );

    return `${person}: founded`;
  }).pipe(
    Effect.tapError((error) => Console.log(`${person}: ${error._tag}, reading again`)),
    Effect.retry({ while: (error) => error._tag === "RevisionConflict", times: 3 }),
  );
```

- Bound the retries. Under heavy contention on one stream a writer can lose several times in a row.
- Retry only `RevisionConflict`. Every other refusal comes back the same however often you send it.
- The Ledger never retries on its own.

Two writers founding the same project at once:

```ts
const program = Effect.all([found("ada"), found("grace")], { concurrency: "unbounded" }).pipe(
  Effect.flatMap((answers) => Console.log(answers)),
  Effect.provide(MemoryLedger.layer()),
);

Effect.runPromise(program);
```

```text
grace: RevisionConflict, reading again
[ 'ada: founded', 'grace: ada was first' ]
```

Both read an empty stream. Ada's append kept, so Grace's, still expecting revision 0, failed `RevisionConflict`. Her
second try read Ada's entry and decided not to append.

## Send again after a lost answer

When an append fails with a `Failure`, such as `Unreachable` through the stub, you cannot know whether it was kept.
Send the same entry again, with the same id and the same `expectedRevision`:

```ts
import { Schedule } from "effect";

const keepRequest = Effect.gen(function* () {
  const ledger = yield* RemoteLedger;

  return yield* ledger
    .append(
      "ci/requests",
      EntryId.make("req-7f3a"),
      { type: "Requested", body: { commit: "abc123" } },
      { expectedRevision: Revision.make(0) },
    )
    .pipe(
      Effect.retry({
        while: (error) => error._tag === "Unreachable" || error._tag === "StorageFailed",
        schedule: Schedule.exponential("100 millis"),
        times: 5,
      }),
    );
});
```

If the first send was kept, the resend answers the first `Placed`, even though the head has moved past
`expectedRevision`: the Ledger checks the id before the revision. Make the id once, before the first send, never per
try.

## Write several entries for one act

One act that writes several entries, to one stream or several, builds their ids from the act's own id with `child`, so
a resend of the whole act gives the same ids:

```ts
import { child, EntryName } from "@kalfa/ledger";

const request = EntryId.make("req-7f3a");
const owed = child(EntryName.make("owed"), request); // "owed:req-7f3a"
```

Each entry is still its own append. Across streams, nothing makes them land together: on a provider with a
`transaction`, use [a transaction](./run-a-transaction.md) for that.

## See also

- [About read, decide, append](../explanation/about-read-decide-append.md): why this is the way on Cloudflare.
- [`append`](../reference/Ledger.md#append) and [One append, step by step](../reference/append-order.md).
