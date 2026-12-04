# Keep your first entries

In this tutorial we will write a small Node program that keeps entries in a ledger in memory. We will append an entry,
send it again and see the Ledger answer the same, append with a stale revision and see it refused, then read the
stream back.

You need Node 26 or newer, pnpm, and a terminal.

## Make a folder for the program

The package is not on npm until its first release, so first we pack it from a checkout of its source repository,
together with `@kalfa/diagnostics`, the one package of that repository it depends on. In the checkout, run:

```sh
pnpm install
pnpm --filter @kalfa/ledger pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/diagnostics pack --pack-destination ~/kalfa-packs
```

Then make an empty folder and install the two archives with `effect`, the package's peer:

```sh
mkdir ledger-demo && cd ledger-demo
npm init -y
npm pkg set type=module
npm install ~/kalfa-packs/kalfa-ledger-0.0.0.tgz ~/kalfa-packs/kalfa-diagnostics-0.0.0.tgz effect@4.1.3
npm install --save-dev tsx
```

Today the ledger archive holds the package's TypeScript source, and Node does not run TypeScript inside
`node_modules`, so we run the program with `tsx`.

## Append one entry

Make a file named `entries.ts` with this text:

```ts
import { Console, Effect } from "effect";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";

const program = Effect.gen(function* () {
  const ledger = yield* Ledger;

  const placed = yield* ledger.append(
    "ci/requests",
    EntryId.make("req-1"),
    { type: "Requested", body: { commit: "abc123" } },
    { expectedRevision: Revision.make(0) },
  );
  yield* Console.log("placed", placed);
}).pipe(Effect.provide(MemoryLedger.layer()));

Effect.runPromise(program);
```

Run it:

```sh
npx tsx entries.ts
```

```text
placed Placed { _tag: 'Placed', revision: 1, position: 1 }
```

We appended one entry to the stream `ci/requests`, under the id `req-1` that we made. The Ledger kept it as the
stream's first entry, revision 1, and the log's first, position 1. `expectedRevision: 0` said we expected the stream to
be empty, and it was.

## Send the same entry again

Add these lines at the end of the function inside `Effect.gen`, after the last `Console.log`:

```ts
const again = yield* ledger.append(
  "ci/requests",
  EntryId.make("req-1"),
  { type: "Requested", body: { commit: "abc123" } },
  { expectedRevision: Revision.make(0) },
);
yield* Console.log("sent again", again);
```

Run it again:

```text
placed Placed { _tag: 'Placed', revision: 1, position: 1 }
sent again Placed { _tag: 'Placed', revision: 1, position: 1 }
```

The second answer is the first one again. The Ledger found `req-1` already in the stream with the same type and body,
so it kept nothing new. This is what a writer does when it lost an answer: it sends the same entry again.

## Append with a stale revision

Now we append a different entry, `req-2`, but still claim the stream is empty. Add these lines after the last
`Console.log`:

```ts
const stale = yield* ledger
  .append(
    "ci/requests",
    EntryId.make("req-2"),
    { type: "Requested", body: { commit: "def456" } },
    { expectedRevision: Revision.make(0) },
  )
  .pipe(Effect.catchTag("RevisionConflict", (conflict) => Effect.succeed(conflict)));
yield* Console.log("stale", stale);
```

Run it:

```text
placed Placed { _tag: 'Placed', revision: 1, position: 1 }
sent again Placed { _tag: 'Placed', revision: 1, position: 1 }
stale { _tag: 'RevisionConflict', expected: 0, actual: 1 }
```

The Ledger refused it with a `RevisionConflict`: we expected revision 0, and the stream's head is at 1. Nothing was
kept. We caught the refusal so the program goes on.

## Read the stream back

Add `Stream` to the first import:

```ts
import { Console, Effect, Stream } from "effect";
```

Then add these lines after the last `Console.log`:

```ts
yield* ledger.read("ci/requests", Revision.make(0)).pipe(
  Stream.runForEach((entry) => Console.log("read", entry.revision, entry.position, entry.id, entry.type, entry.body)),
);
```

Run it:

```text
placed Placed { _tag: 'Placed', revision: 1, position: 1 }
sent again Placed { _tag: 'Placed', revision: 1, position: 1 }
stale { _tag: 'RevisionConflict', expected: 0, actual: 1 }
read 1 1 req-1 Requested { commit: 'abc123' }
```

The read gives every entry after revision 0, oldest first. The stream holds one entry: the resend kept nothing, and the
stale append was refused.

The whole file now reads:

```ts
import { Console, Effect, Stream } from "effect";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";

const program = Effect.gen(function* () {
  const ledger = yield* Ledger;

  const placed = yield* ledger.append(
    "ci/requests",
    EntryId.make("req-1"),
    { type: "Requested", body: { commit: "abc123" } },
    { expectedRevision: Revision.make(0) },
  );
  yield* Console.log("placed", placed);

  const again = yield* ledger.append(
    "ci/requests",
    EntryId.make("req-1"),
    { type: "Requested", body: { commit: "abc123" } },
    { expectedRevision: Revision.make(0) },
  );
  yield* Console.log("sent again", again);

  const stale = yield* ledger
    .append(
      "ci/requests",
      EntryId.make("req-2"),
      { type: "Requested", body: { commit: "def456" } },
      { expectedRevision: Revision.make(0) },
    )
    .pipe(Effect.catchTag("RevisionConflict", (conflict) => Effect.succeed(conflict)));
  yield* Console.log("stale", stale);

  yield* ledger.read("ci/requests", Revision.make(0)).pipe(
    Stream.runForEach((entry) => Console.log("read", entry.revision, entry.position, entry.id, entry.type, entry.body)),
  );
}).pipe(Effect.provide(MemoryLedger.layer()));

Effect.runPromise(program);
```

## What we did

We kept an entry under an id we made, sent it again and got the same answer, saw a stale `expectedRevision` refused
with a `RevisionConflict`, and read the stream back. That is the Ledger's whole promise: one place per entry, a resend
that is always safe, and an append that keeps only while the stream is where we saw it.

Next, the how-to guides for the calls a real program makes:

- [How to append with an expected revision](../how-to/append-with-an-expected-revision.md): read, decide, append, and
  retry on a conflict.
- [How to read a stream](../how-to/read-a-stream.md): keep some types, and pick up where you left off.
- [How to wait for a stream to grow](../how-to/wait-for-a-stream-to-grow.md): wait, then read what came.
- [How to bind the Ledger object in a Wrangler app](../how-to/bind-the-ledger-object-in-a-wrangler-app.md): run the
  same calls on Cloudflare.
