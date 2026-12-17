# How to add an admission

Use this to let entries in or refuse them inside the append, where the rule sees the log and what it writes is kept
with the entry or not at all: a quota, a check of who may write a stream. Here, a bot may append two actions, and each
one is charged to a quota stream.

## Declare the admission's tag

An admission's tag is a plain Effect tag whose service is a `LedgerAdmission`. Key it as your package keys its tags:

```ts
import { defaults, EntryId, Ledger, LedgerAdmission } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Console, Context, Effect, Layer, Result } from "effect";

class Quota extends Context.Service<Quota, LedgerAdmission.LedgerAdmission>()("app/Quota") {}
```

## Write its rule

`admit(entry, tx)` is synchronous and answers a `Result`: `Result.void` lets the entry in, `Result.fail(reason)`
refuses it. `tx` is the append's handle: read the log, and append your own charges.

```ts
const quota = Layer.succeed(
  Quota,
  Quota.of({
    admit: (entry, tx) => {
      if (!entry.stream.startsWith("bot/")) return Result.void;

      const next = tx.head("quota/bot").revision + 1;

      if (next > 2) return Result.fail("the bot used its 2 actions");

      const charged = tx.append("quota/bot", EntryId.make(`charge-${next}`), {
        type: "Charged",
        body: { stream: entry.stream },
      });

      return Result.isFailure(charged)
        ? Result.fail(`the charge was refused: ${charged.failure._tag}`)
        : Result.void;
    },
  }),
);
```

- A charge's append runs no admission, so a quota never charges for its own charges.
- Never append to the stream being admitted, and never call the ledger itself: either breaks the admission, and the
  append dies.
- A reason is short text a person reads. Put no body or metadata in it.

## Hand the provider its list

Pass the tags to the provider's layer, in the order they should run, and provide their layers. Leave out a layer and the
program does not compile:

```ts
const ledger = MemoryLedger.layer(defaults, [Quota]).pipe(Layer.provide(quota));

const program = Effect.gen(function* () {
  const ledger = yield* Ledger;

  for (const n of [1, 2, 3]) {
    const answer = yield* Effect.result(
      ledger.append("bot/actions", EntryId.make(`comment-${n}`), {
        type: "CommentPosted",
        body: { n },
      }),
    );
    yield* Console.log(
      `comment-${n}`,
      Result.isSuccess(answer) ? `placed at position ${answer.success.position}` : answer.failure,
    );
  }
}).pipe(Effect.provide(ledger));

Effect.runPromise(program);
```

```text
comment-1 placed at position 2
comment-2 placed at position 4
comment-3 {
  _tag: 'AdmissionRefused',
  admission: 'app/Quota',
  reason: 'the bot used its 2 actions'
}
```

Each kept action sits after its charge in the log, so the positions go 2 and 4. The third was refused, and nothing of
it was kept.

- On SQLite, the list is the third parameter: `SqliteLedger.layer(database, settings, [Quota])`.
- On Cloudflare, give the class `admissions: { list: [Quota], layer: quota }`. See
  [How to bind the Ledger object in a Wrangler app](./bind-the-ledger-object-in-a-wrangler-app.md#add-admissions).

## See also

- [About stamps and admissions](../explanation/about-stamps-and-admissions.md).
- [`LedgerAdmission`](../reference/LedgerAdmission.md): every rule of step 11.
