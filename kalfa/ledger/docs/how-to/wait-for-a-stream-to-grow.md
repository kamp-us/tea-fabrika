# How to wait for a stream to grow

Use this when a reader must act once a stream has new entries: a program waiting for a result, a page following a
journal. `wait(stream, after)` answers once the stream holds an entry past `after`, then you read from `after` to see
what came.

## Wait, then read

`wait` answers a revision past `after`, but not always the first new one: two appends may land before it answers. So
read from `after`, not from the revision it answered:

```ts
import { EntryId, Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Console, Effect, Option, Stream } from "effect";

const RESULTS = "ci/results";

// Wait for entries past `after`, print them, and answer the last revision read.
const nextResults = (after: Revision) =>
  Effect.gen(function* () {
    const ledger = yield* RemoteLedger;

    yield* ledger.wait(RESULTS, after);

    return yield* ledger.read(RESULTS, after).pipe(
      Stream.tap((entry) => Console.log("result", entry.revision, entry.body)),
      Stream.runFold(
        () => after,
        (_, entry) => entry.revision,
      ),
    );
  });
```

A wait on a stream that is already past `after` answers at once.

## Follow a stream

Loop: each round starts after the last revision the round before read. Here a follower reads three results while a
writer appends them:

```ts
const follow = Effect.gen(function* () {
  let after = Revision.make(0);

  while (after < 3) {
    after = yield* nextResults(after);
  }
});

const write = Effect.gen(function* () {
  const ledger = yield* Ledger;
  const results = ["passed", "failed", "passed"];

  for (const [at, result] of results.entries()) {
    yield* Effect.sleep("20 millis");
    yield* ledger.append(RESULTS, EntryId.make(`result-${at + 1}`), {
      type: "Result",
      body: result,
    });
  }
});
```

## Bound a wait

A wait ends otherwise only when you interrupt it. Bound it with `Effect.timeout` or `Effect.timeoutOption` when you must
not wait long:

```ts
const quiet = Effect.gen(function* () {
  const ledger = yield* RemoteLedger;

  return yield* ledger.wait("ci/quiet", Revision.make(0)).pipe(Effect.timeoutOption("100 millis"));
});

const program = Effect.gen(function* () {
  yield* Effect.all([follow, write], { concurrency: "unbounded" });

  const grown = yield* quiet;
  yield* Console.log("ci/quiet grew:", Option.isSome(grown));
}).pipe(Effect.provide(MemoryLedger.layer()));

Effect.runPromise(program);
```

```text
result 1 passed
result 2 failed
result 3 passed
ci/quiet grew: false
```

A wait on a stream name no append would take, such as an empty name, waits until it is interrupted, so a bound
matters there too.

## On Cloudflare

Through `stub`, the same `wait` call parks in the Ledger object: the object holds nothing running, and your object's
`Reader` is woken when the stream grows, or asks again at its recheck, 20 seconds when left out. Your code does not
change, but your object must be a reader. See
[How to bind the Ledger object in a Wrangler app](./bind-the-ledger-object-in-a-wrangler-app.md).

## See also

- [About parked waits](../explanation/about-parked-waits.md).
- [`wait`](../reference/Ledger.md#wait).
