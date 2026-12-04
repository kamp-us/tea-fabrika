# The memory ledger

`@kalfa/ledger/memory` gives a Ledger kept in the process, for tests and small tools.

```ts
import * as MemoryLedger from "@kalfa/ledger/memory";
```

## `layer(settings?, admissions?)`

`Layer<Ledger | RemoteLedger, never, admissions>`: a new, empty Ledger, one service under both keys, with the app's
[admissions](./LedgerAdmission.md) in their order.

- `settings` defaults to [`defaults`](./values.md#defaults), 2,000,000 bytes.
- A setting the schema refuses, such as `0`, `1.5` or `NaN` sent past the types, dies when the layer is built, naming
  `limits.bytes`. A list that holds one tag twice dies naming its key.
- Each build of the layer starts empty, and two builds share nothing.

## What it keeps

- Each entry's body and metadata are kept as JSON text, as a SQLite row is, and parsed again on the way out. A caller
  that changes what it sent or what it read changes nothing kept.
- Its whole state is one value, changed by one `SubscriptionRef.modify` for each append and each whole transaction, so
  the decision and the keep are one step. A state is published only once it is kept: a transaction publishes once,
  when it keeps, and never its draft.
- The admissions run inside the modify, on a draft, so their charges are kept with the entry or not at all.

## Its calls

- A read takes its entries when it runs, so an append made while a caller consumes the stream is not in it.
- A wait reads the published states in its own fiber and takes one turn of the scheduler before it answers, so the
  caller's code after a wait never runs inside the append that woke it.
- It logs nothing and raises no `Failure`: nothing in memory can fail to answer.
