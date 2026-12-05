# How to follow a stream

Use this when a page or a program must show every entry of a stream as it is kept: a pane that lists a journal, a log
that grows while you watch. `follow(stream, after)` gives each entry past `after`, oldest first, each once: first the
entries already kept, then each new one once it is kept. It never ends by itself; you stop it by interrupting it.

## Open a pane

A pane shows what the stream already holds, then each new entry. Follow from 0 to get the whole stream:

```ts
import { Console, Effect, Fiber, Stream } from "effect";
import { EntryId, Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";

const JOURNAL = "app/journal";

// Prints each entry of the journal, and keeps the revision of the last one it showed.
const pane = (after: Revision, shown: { last: Revision }) =>
  Effect.gen(function* () {
    const ledger = yield* RemoteLedger;

    yield* ledger.follow(JOURNAL, after).pipe(
      Stream.runForEach((entry) =>
        Effect.sync(() => {
          shown.last = entry.revision;
        }).pipe(Effect.andThen(Console.log("line", entry.revision, entry.body))),
      ),
    );
  });
```

The follow does not end when it caught up: it waits for the next entry. Run it in its own fiber, and interrupt that
fiber when the pane closes. To show only some entries, follow and keep the ones you want with `Stream.take` or
`Stream.filter`; taking only some ends the follow too.

## Resume after a lost connection

Over a connection, a follow fails once the connection is lost. Follow again from the revision of the last entry you
got: you get exactly the entries you missed, then the new ones, none twice.

```ts
const program = Effect.gen(function* () {
  const ledger = yield* Ledger;
  const shown = { last: Revision.make(0) };

  yield* ledger.append(JOURNAL, EntryId.make("j-1"), { type: "Line", body: "started" });

  const first = yield* Effect.forkChild(pane(Revision.make(0), shown));

  yield* Effect.sleep("20 millis");
  // The pane is gone, as a closed tab or a lost connection takes it, and an entry comes meanwhile.
  yield* Fiber.interrupt(first);
  yield* ledger.append(JOURNAL, EntryId.make("j-2"), { type: "Line", body: "missed" });

  const again = yield* Effect.forkChild(pane(shown.last, shown));

  yield* ledger.append(JOURNAL, EntryId.make("j-3"), { type: "Line", body: "new" });
  yield* Effect.sleep("20 millis");
  yield* Fiber.interrupt(again);
}).pipe(Effect.provide(MemoryLedger.layer()));

Effect.runPromise(program);
```

```text
line 1 started
line 2 missed
line 3 new
```

To show only the newest entries, read the stream to its last revision yourself, then follow from there.

## On Cloudflare

Over a signed-in connection to the Ledger object, a follow is one saved row in the object and nothing running: the
object can sleep while a page follows ten streams. After each write, the object pushes the entries each follow is behind
on to its connection. Through `stub`, a program's follow is made of a read and a wait, and your object must be a
reader; see [How to wait for a stream to grow](./wait-for-a-stream-to-grow.md#on-cloudflare).

A follow of a stream name no append would take, such as an empty name, gives nothing and never ends. An `after` below 0
or past the largest safe integer dies with the Ledger's own text, as `read` does.

## See also

- [`follow`](../reference/Ledger.md#follow).
- [About parked waits](../explanation/about-parked-waits.md), which also says how a follow is held in the Ledger object.
