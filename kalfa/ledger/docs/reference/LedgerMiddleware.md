# `LedgerMiddleware`

Stamps. A stamp fills one slot of every entry's metadata, on the caller's side, before the Ledger sees the entry. The
code name follows Effect's `RpcMiddleware`.

```ts
import { LedgerMiddleware } from "@kalfa/ledger";
```

## `Service`

```ts
LedgerMiddleware.Service<Self, { requires?: R }>()(id, { slot });
```

Declares a stamp's tag: a class whose service is a `LedgerMiddleware`. `slot` is a static of the class. `requires` is
the service its layer needs, in the types only: no value holds it. With no `requires`, the layer needs nothing.

## `ServiceClass<Self, Name, Slot, Requires>`

The type of a tag `Service` makes: a `Context.ServiceClass` with `readonly slot: Slot`.

## `AnyService`

Any tag `wrap` and `wrapRemote` take: a `Context.Key` of a `LedgerMiddleware` with a `slot`.

## `LedgerMiddleware`

`{ readonly fill: Effect<Fill> }`: the service of a tag. `fill` cannot fail and needs nothing.

## `Fill`

`(entry: NewEntry) => Option<Json>`: a slot's value for one entry, some JSON or none to leave the slot out.

## `layer(tag, fill)`

`Layer<Self, never, R>`: the tag's layer. `fill` may need only what the tag declares, and the layer needs exactly that, so
an app that leaves out a stamp's layer, or what that layer needs, does not compile.

- Each call runs `fill` in the caller's context merged over the layer's, so a service the caller provides around a call
  wins.
- The span the layer was built in is left out, so `Effect.currentSpan` inside `fill` is the caller's span, and none for
  a call with none.

## `wrap(...tags)`

`Layer<Ledger | RemoteLedger, never, Ledger | tags>`: a stamped Ledger over a `Ledger`, one service under both keys.

- Every `append`, and every `tx.append` inside a `transaction`, carries each tag's slot. Read code that asks for the
  `RemoteLedger` behind it is stamped too.
- The fills run once per call, in the order given, before the call: once for a plain append, and once for a whole
  transaction, however many appends its step makes. Each tag's function gets the entry as stamped so far.
- `read`, `wait` and `streams` pass through unchanged.
- Two tags with one slot, or one tag twice, die when the layer is built, naming the slot.

## `wrapRemote(...tags)`

`Layer<RemoteLedger, never, RemoteLedger | tags>`: the same stamps over a `RemoteLedger` alone, for a client that reaches
the Ledger only over a connection, such as one holding a `stub`. It needs no `Ledger`. The fills and the check of the
slots are `wrap`'s.

## `stamp(tag)`

`Effect<Stamp, never, Self>`: one tag's stamp, read now, for code that builds an entry by hand, or a test.

## `Stamp`

`(entry: NewEntry) => NewEntry`: fills one slot, or each slot of a wrap, and changes nothing else. Made by `stamp` and
`wrap`, never by hand.

## The rules of a stamped append

- **A slot belongs to its stamp.** What a writer sent under a stamp's slot is replaced, and removed when the stamp
  answers none. Every other slot the writer sent stays as it was. The type and body are not touched.
- **The caller's entry is read once,** as step 3 of an append reads it. An entry that is no plain object of `type`, `body`
  and maybe `metadata` is handed on as it came. The metadata is read once, as step 6 reads it, and the stamps set their
  slots on the plain record that read gives. Metadata step 6 would refuse goes on unstamped, so the Ledger refuses it
  naming its part, as it does with no stamp.
- **The Ledger checks the stamped entry.** The size counts the stamps' bytes. A resend compares the type and body only,
  and the entry keeps its first metadata.
- **A fill that dies, or a function that throws,** is a defect of its package: the call dies and keeps nothing, and a
  transaction keeps none of its step's appends.
- **No span of its own.** A stamped append is the provider's one `ledger.append`, and a stamped transaction its one
  `ledger.transaction`. The fills run before the inner call, outside its span, so the `ledger.append` span is a child
  of the writer's span. No slot's value goes into a span, a log line or a refusal.
- **The Ledger reads no slot.** A package encodes its value with its own schema before it fills the slot, and decodes
  `entry.metadata[Tag.slot]` with that schema on the way back.
