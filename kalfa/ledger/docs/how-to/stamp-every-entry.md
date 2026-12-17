# How to stamp every entry

Use this when your package must put something on every entry an app appends, such as who asked: a stamp fills one slot
of each entry's metadata on the caller's side, before the Ledger sees the entry. Here, a stamp writes the name of whoever
asked into the slot `asker`.

## Declare the stamp's tag

Name its slot, and the service its layer needs:

```ts
import { EntryId, Ledger, LedgerMiddleware, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Console, Context, Effect, Layer, Option, Stream } from "effect";

class Asker extends Context.Service<Asker, { readonly name: string }>()("app/Asker") {}

class AskerStamp extends LedgerMiddleware.Service<AskerStamp, { requires: Asker }>()(
  "app/AskerStamp",
  {
    slot: "asker",
  },
) {}
```

## Give its layer

`LedgerMiddleware.layer(tag, fill)` takes an Effect, read once per call in the caller's context, that answers the
slot's value for each entry, some JSON or none:

```ts
const asker = LedgerMiddleware.layer(
  AskerStamp,
  Effect.map(Effect.service(Asker), (who) => () => Option.some(who.name)),
);
```

A value that is not JSON already: encode it with your own schema first, and decode `entry.metadata[AskerStamp.slot]`
with that schema when you read it back.

## Wrap the app's Ledger

`LedgerMiddleware.wrap(...tags)` gives a stamped Ledger over a Ledger, under both keys, in the order given. Leave out a
stamp's layer, or what it needs, and the program does not compile:

```ts
const ledger = LedgerMiddleware.wrap(AskerStamp).pipe(
  Layer.provide(MemoryLedger.layer()),
  Layer.provide(asker),
  Layer.provide(Layer.succeed(Asker, Asker.of({ name: "the app" }))),
);

const program = Effect.gen(function* () {
  const ledger = yield* Ledger;

  yield* ledger.append("bot/actions", EntryId.make("comment-1"), {
    type: "CommentPosted",
    body: { issue: 2411 },
  });

  // A route says who asked around its handler; the caller's context wins over what the layer holds.
  yield* ledger
    .append("bot/actions", EntryId.make("comment-2"), {
      type: "CommentPosted",
      body: { issue: 2412 },
      metadata: { asker: "a forged name" },
    })
    .pipe(Effect.provideService(Asker, Asker.of({ name: "board-token" })));

  yield* ledger
    .read("bot/actions", Revision.make(0))
    .pipe(Stream.runForEach((entry) => Console.log(entry.id, entry.metadata)));
}).pipe(Effect.provide(ledger));

Effect.runPromise(program);
```

```text
comment-1 { asker: 'the app' }
comment-2 { asker: 'board-token' }
```

The second entry sent its own `asker`, and the stamp replaced it: a slot belongs to its stamp. A writer's other slots
pass through as sent.

## Stamp a client's RemoteLedger

A client that reaches the Ledger only over a connection, such as an object holding a `stub`, wraps its `RemoteLedger`
with `LedgerMiddleware.wrapRemote(...tags)` instead. It needs no `Ledger`.

## See also

- [About stamps and admissions](../explanation/about-stamps-and-admissions.md).
- [`LedgerMiddleware`](../reference/LedgerMiddleware.md): every rule of a stamped append.
