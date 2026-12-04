# How to read a stream

Use this to get a stream's entries, all of them or only some types, and to pick up later where you left off. A read is
a `Stream` of `Entry`, oldest first, each once.

## Read after a revision, keeping some types

Pass the last revision you already have as `after`, `0` for the whole stream. Pass `types` to keep only some entries:

```ts
import { type Array as Arr, Console, Effect, Stream } from "effect";
import { EntryId, Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";

const BUILDS = "ci/builds";

// Print each finished build after `after`, and answer the last revision read, to start from next time.
const finishedBuilds = (after: Revision, types: Arr.NonEmptyReadonlyArray<string>) =>
  Effect.gen(function* () {
    const ledger = yield* RemoteLedger;

    return yield* ledger.read(BUILDS, after, { types }).pipe(
      Stream.tap((entry) => Console.log("read", entry.revision, entry.id, entry.type)),
      Stream.runFold(
        () => after,
        (_, entry) => entry.revision,
      ),
    );
  });
```

`types` is a non-empty list in its type, so `[]` does not compile. Leave `types` out to read every entry.

## Pick up where you left off

Keep the revision a read answered, and pass it as `after` next time:

```ts
const program = Effect.gen(function* () {
  const ledger = yield* Ledger;
  const append = (id: string, type: string) => ledger.append(BUILDS, EntryId.make(id), { type, body: {} });

  yield* append("b1", "Started");
  yield* append("b1-done", "Finished");
  yield* append("b2", "Started");

  const last = yield* finishedBuilds(Revision.make(0), ["Finished"]);
  yield* Console.log("next time, read after", last);

  yield* append("b2-done", "Finished");

  yield* finishedBuilds(last, ["Finished"]);
}).pipe(Effect.provide(MemoryLedger.layer()));

Effect.runPromise(program);
```

```text
read 2 b1-done Finished
next time, read after 2
read 4 b2-done Finished
```

The revision you keep is the last entry the read gave, not the stream's head: entry 3, a `Started`, was skipped. Reading
after 2 again reads entry 3 from storage once more and drops it: `types` filters each page after it is read, so it saves
nothing on storage. If many entries of other types sit after the last one you keep, keep the head's revision too, from a
read without `types`, and start there next time. To append with an expected revision, you need the head itself, so read
without `types`, as in [How to append with an expected revision](./append-with-an-expected-revision.md).

## Know what a read sees

- A read gives the stream as it stood at its first page, and stops at that head. An entry appended while you consume
  the read is in the next read, not this one.
- A read takes entries from storage one page at a time, as you pull, so reading a big stream holds one page in memory.
  Stop early with `Stream.take` or `Stream.takeWhile` and the rest is never read.
- A read fails with `EmptyTypes` only when a `types` list is empty at run time, sent past the types. When your types come
  from somewhere else, check the list with `Array.isReadonlyArrayNonEmpty` and leave `types` out when it is empty, if
  you mean every entry.
- A read on a provider with storage can fail with a `Failure` after giving some entries. Keep the revision of the last
  entry you handled, and read again after it.

## See also

- [How to wait for a stream to grow](./wait-for-a-stream-to-grow.md): wait, then read what came.
- [`read`](../reference/Ledger.md#read) and [`Entry`](../reference/values.md#entry).
