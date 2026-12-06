# How to run a transaction

Use this when code that runs where the log is must read and append as one: nothing else appends between the read and
the append, and the appends land together or not at all. The memory ledger, SQLite and the Ledger object's own `layer`
have a transaction. A program that reaches the Ledger through `stub` does not: it
[appends with an expected revision](./append-with-an-expected-revision.md) instead.

## Write the step

`transaction(step)` runs a plain, synchronous function with a handle, `tx`, and answers what the step returns:

```ts
import { Console, Effect, Result } from "effect";
import { EntryId, Ledger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";

const found = (person: string) =>
  Effect.gen(function* () {
    const ledger = yield* Ledger;

    return yield* ledger.transaction((tx) => {
      if (tx.head("project/p1/founders").revision > 0) {
        return { founded: false }; // somebody was first
      }

      const placed = tx.append("project/p1/founders", EntryId.make(`founder-${person}`), {
        type: "Founded",
        body: { person },
      });

      if (Result.isFailure(placed)) {
        throw placed.failure; // a thrown refusal: nothing is kept, and the transaction fails with it
      }

      return { founded: true };
    });
  });

const program = Effect.gen(function* () {
  yield* Console.log("ada", yield* found("ada"));
  yield* Console.log("grace", yield* found("grace"));
}).pipe(Effect.provide(MemoryLedger.layer()));

Effect.runPromise(program);
```

```text
ada { founded: true }
grace { founded: false }
```

- `tx.read`, `tx.get`, `tx.head` and `tx.append` answer at once, from the log as the step has left it, so a step sees
  its own appends.
- `tx.append` answers a `Result`: read it, and throw its failure to give up. `tx.append` takes no
  `expectedRevision`, since nothing else appends while the step runs.
- The head of an empty stream is `{ revision: 0, position: 0 }`.

## Give up

Throw. Nothing the step appended is kept. A thrown `Refusal` fails the transaction with that refusal; anything else
thrown is a defect, and the transaction dies with it.

## Read a long stream in a step

`tx.read` answers one page, `{ entries, next }`, never the whole stream: a step that read a long stream of big entries
at once could fill the memory it runs in. To read all of it, read again after each page's `next` until it is none:

```ts
import { Effect, Option } from "effect";
import { Ledger, Revision } from "@kalfa/ledger";

const orderIds = Effect.gen(function* () {
  const ledger = yield* Ledger;

  return yield* ledger.transaction((tx) => {
    const ids: Array<string> = [];
    let after = Option.some(Revision.make(0));

    while (Option.isSome(after)) {
      const page = tx.read("orders", after.value, { types: ["Ordered"] });

      for (const entry of page.entries) {
        ids.push(entry.id);
      }

      after = page.next;
    }

    return ids;
  });
});
```

- Hold on to what you need from each page, not the pages: then only one page is in memory at a time.
- A page may hold no entries and still have a `next`, when none of the rows it took has a type you asked for. Keep
  reading; only a `next` of none ends the stream.
- Each read sees the stream as the step has left it, so an entry the step appends between two pages is in a later page.
- `{ limit }` asks for fewer rows than a page. It never gives more than one page.
- The walk still runs inside the one transaction, so a step over a very long stream holds the log for every page it
  reads.

## Keep the step synchronous

- Never make the step `async`, and never answer an `Effect` from it: either dies, keeping nothing. Do the slow work
  before the transaction, and hand the step what it needs.
- Never call the ledger itself from inside the step, such as through `Effect.runSync`: it dies, and so does the
  transaction. Use `tx`.
- Never keep `tx` for later: a call after the step returned throws.

A helper that takes a step and hands it on types its parameter `Step<A>`:

```ts
import type { Step } from "@kalfa/ledger";

const logged = <A>(step: Step<A>) =>
  Effect.gen(function* () {
    const ledger = yield* Ledger;
    const answer = yield* ledger.transaction(step);
    yield* Console.log("the transaction answered", answer);

    return answer;
  });
```

## See also

- [About read, decide, append](../explanation/about-read-decide-append.md): when a transaction fits, and when it cannot.
- [`transaction`](../reference/Ledger.md#transaction), [`Transaction`](../reference/Ledger.md#transaction-a-steps-handle)
  and [`Page`](../reference/Ledger.md#page).
