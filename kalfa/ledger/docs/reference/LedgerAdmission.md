# `LedgerAdmission`

Admissions. An admission is a rule a package or the app adds that lets an entry in or refuses it, inside the append:
step 11 of [One append, step by step](./append-order.md). Every admission must let the entry in.

```ts
import { LedgerAdmission } from "@kalfa/ledger";
```

## `LedgerAdmission`

`{ readonly admit: Admit }`: the service of an admission's tag. A tag is a plain
`Context.Service<Self, LedgerAdmission.LedgerAdmission>()(key)`, keyed as a package keys its tags. Its layer is plain
`Layer.succeed` or `Layer.effect`: there is no tag maker and no layer helper. `admit` is called on the service, so a
class whose `admit` is a method reading `this` works as written.

## `Admit`

`(entry: Incoming, tx: Transaction, prefix?: Prefix) => Result<void, string>`. Synchronous. `Result.void` lets the entry in, and
`Result.fail(reason)` refuses it.

## `Prefix`

`prefix(stream)` returns `{ ledger, committed }`. The opaque object `ledger` identifies one provider instance.
`committed` is the stream revision before this atomic change, even after a step or another admission has appended.
Use that revision to cache a fold per provider and stream. Read later entries through `tx` for this decision only.
The prefix function expires when `admit` returns. Without it, read from the beginning.

## `Incoming`

`Pick<Entry, "stream" | "id" | "type" | "body" | "metadata">`: the entry as it will be kept, read back from the checked
text. Each admission gets a new copy, so no admission can change what is kept or what the next one sees. It has no
revision, position or arrival yet, since an admission runs before the entry has a place.

## `AnyAdmission`

`Context.Key<unknown, LedgerAdmission>`: any tag a provider's layer takes. Its `key` is the admission's name in
`AdmissionRefused`.

## The list

Every provider's layer takes the list as its admissions parameter: `MemoryLedger.layer(settings, [A, B])`,
`SqliteLedger.layer(database, settings, [A, B])`, and the Ledger object's `admissions: { list, layer }`.

- The layer needs each listed tag's service, so a list whose layer is left out does not compile.
- The admissions run in the list's order. The order changes only which refusal comes back.
- A list that holds one tag twice dies when the layer is built, naming the key. A tag whose key is no text, made past
  the types, dies when the layer is built too.
- An empty list, or none, admits every entry and changes nothing.

## The rules of step 11

- **Every admission runs on every entry** a writer appends, plain or inside a transaction's step, whatever its metadata
  says. It reads its own slots as the entry will be kept with them, after the stamps.
- **The id and the checks come first.** An entry that steps 1 to 8 refuse, a resend, a reused id and a moved head answer
  before any admission runs.
- **The handle `tx`** is a step's handle: `read`, `get`, `head` and `append`, on the log as it is without the entry, with
  the charges of the admissions before it in this append.
  - Its `read` answers one page, as a step's does: an admission that needs a whole stream reads again after each page's
    `next` until it is none. See [`Page`](./Ledger.md#page).
  - An admission's append runs steps 1 to 10 and no admission.
  - Each admission gets its own handle, which works only while its `admit` runs. A call after it returned throws an
    `Error` naming the call.
  - An append to the stream being admitted throws, and breaks the admission whatever it then answers.
- **What an admission appends** is kept with the entry or not at all.
- **The first refusal stops.** No later admission runs, and the append fails `AdmissionRefused { admission, reason }`,
  keeping nothing, the earlier admissions' charges included. A later append takes the position it would have had if the
  refused one had never run.
- **A reason** is short text a person reads. It holds no body or metadata.
- **Inside a step,** a refused `tx.append` throws the `AdmissionRefused` itself. It is never a value of the `Result`. The
  transaction fails with that refusal and keeps nothing, also when the step catches it: every later call of the handle
  throws an `Error`, and the step's answer is dropped. An admission inside a step sees the step's earlier appends.
- **A broken admission** is a defect of its package: one that throws (a thrown refusal too), answers no `Result` of text
  (a `Promise`, an `Effect`, `undefined`), appends to the stream it admits, or calls the ledger it runs in, also when it
  catches what that call throws. The append dies with a defect that names the admission, and keeps nothing. Inside a
  step, the transaction dies, also when the step catches.
- **Each part of an answer is read once.** A reason that is text when read and something else after is a refusal with
  that first text.
- **No span of its own.** An admission and its appends make no span of their own. See [Spans](./spans.md) for what a
  refused append's span holds.
