# `Ledger` and `RemoteLedger`

The two services every provider gives, and the types their calls take.

```ts
import { followByWaiting, Ledger, RemoteLedger } from "@kalfa/ledger";
import type {
  AppendOptions,
  Head,
  Page,
  ReadOptions,
  Step,
  StepReadOptions,
  Transaction,
} from "@kalfa/ledger";
```

## `RemoteLedger`

`Context.Service` keyed `@kalfa/ledger/Ledger.RemoteLedger`. The Ledger as a client reaches it over a connection: five
calls and no `transaction`.

| Call                                  | Type                                                                                |
| ------------------------------------- | ----------------------------------------------------------------------------------- |
| `append(stream, id, entry, options?)` | `(string, EntryId, NewEntry, AppendOptions?) => Effect<Placed, Refusal \| Failure>` |
| `read(stream, after, options?)`       | `(string, Revision, ReadOptions?) => Stream<Entry, EmptyTypes \| Failure>`          |
| `wait(stream, after)`                 | `(string, Revision) => Effect<Revision, Failure>`                                   |
| `follow(stream, after)`               | `(string, Revision) => Stream<Entry, Failure>`                                      |
| `streams(prefix)`                     | `(string) => Stream<string, Failure>`                                               |

Every layer that gives the `Ledger` gives the `RemoteLedger` too, as the same ledger. `(yield* RemoteLedger).transaction`
does not compile.

## `Ledger`

`Context.Service` keyed `@kalfa/ledger/Ledger`. Everything a `RemoteLedger` has, and one more call:

| Call                | Type                                            |
| ------------------- | ----------------------------------------------- |
| `transaction(step)` | `<A>(Step<A>) => Effect<A, Refusal \| Failure>` |

The memory ledger, the SQLite ledger and the Ledger object's own `layer` give it. `stub` does not.

## `append`

- Answers a `Placed`: the revision and position the entry was given.
- There is no append without an id. The same entry sent again under the same id answers the first `Placed` and keeps
  nothing. The same id with another type or body is `IdReused`. Metadata takes no part.
- `options.expectedRevision` is the revision of the head the writer read, `0` for an empty stream. When the head has
  moved, the append fails `RevisionConflict`. Left out, there is no check.
- The full order of checks is [One append, step by step](./append-order.md).

## `read`

- A stream of the entries with a revision above `after`, oldest first, once.
- `options.types` keeps the entries whose `type` is one of them. It is a non-empty list, or it is left out. A list that
  is empty anyway, sent past the types, fails the read with `EmptyTypes`.
- A read takes its entries from storage one page at a time, each page only when its caller pulls. A page holds as many
  entries as fit 4 MB at the entry size limit, from 1 to 256: 2 at the default limit.
- The read gives the stream as it stood at its first page and stops at that head. An entry appended while it runs is
  in the next read.
- A failure of the storage on a later page ends the read with that failure, after the entries it already gave.
- A stream name that no append would take reads nothing.
- An `after`, a `types` or an `options` that is bad, sent past the types, dies with a defect naming it.

## `wait`

- Answers a revision `r` with `after < r <= head`, once an entry past `after` is kept, at once when one already is.
- Only a kept entry answers a wait: a plain append, or a transaction that returned. An append to another stream (one
  whose name starts with this one's, too), a refused append, a resend and a transaction that threw answer none.
- An append never waits on a reader and runs no reader's code. A woken wait goes on in its own fiber, after the append
  has answered.
- A wait ends otherwise only when its caller interrupts it. A wait on a stream name no append would take waits until
  it is interrupted.
- An `after` that is no revision, sent past the types, dies with a defect naming `after`.

## `follow`

- A stream of every entry with a revision above `after`, oldest first, each once: those kept before it started, then
  each new one once it is kept. Only a kept entry comes, as for `wait`.
- It never ends by itself. Its caller stops it by interrupting it, or by taking only some of what it gives.
- A caller that lost its follow follows again from the revision of the last entry it got, and misses nothing.
- A stream name no append would take gives nothing and never ends.
- An `after` that is no revision, sent past the types, dies with the Ledger's own text, as `read` does.
- In one process, and through `stub`, a follow is a read, then a wait, then a read, as `followByWaiting` builds it from
  any ledger that can read and wait. Over a connection to the Ledger object, the object pushes the entries; see
  [`@kalfa/ledger/cloudflare`](./cloudflare.md).

## `streams`

- A stream of the names of the streams that hold an entry and start with `prefix`, each once, in no promised order.
- The compare is plain text, character by character: `%`, `_`, `*`, `?`, `[`, `.` and `\` are plain characters, and
  letter case counts. The empty prefix lists every stream.
- A stream exists once it holds an entry. A stream whose every append was refused is never listed.
- A list takes its names one page at a time, each page only when its caller pulls. A page of names is the same size as
  a page of a read, since a name counts toward an entry's bytes: 2 names at the default limit.
- The list gives the log as it stood at its first page. A stream made while it runs is in the next list, and a stream
  appended to while it runs is given once.
- A failure of the storage on a later page ends the list with that failure, after the names it already gave.
- A prefix with a lone surrogate lists nothing. A prefix that is no text, sent past the types, dies with a defect
  naming `prefix`.

## `transaction`

- Runs `step(tx)` once, on the log, and answers what the step returns. While it runs, no other append or transaction
  runs.
- The step's appends are kept only when it returns. A thrown `Refusal` fails the transaction with that refusal.
  Anything else thrown dies with what was thrown. Nothing is kept in either case.
- A step that answers a `Promise` or an `Effect` dies with a defect that says a step is synchronous, and keeps nothing.
  The types refuse a step that answers a `Promise`.
- A plain `append` or `transaction` of the same ledger, run while a step runs, dies with a defect that says a step may
  not call the ledger. The transaction around it dies too, keeping nothing.
- Every append of a transaction takes the one clock reading made when it began.
- `RemoteLedger` has no `transaction`.

## `AppendOptions`

`{ readonly expectedRevision?: Revision }`.

## `ReadOptions`

`{ readonly types?: NonEmptyReadonlyArray<string> }`.

## `StepReadOptions`

`{ readonly types?: NonEmptyReadonlyArray<string>; readonly limit?: number }`: what a step's read may be told. `types`
is a read's. `limit` is the most rows the read takes from storage, a whole number from 1. Left out, the read takes one
page; above a page, it still takes one page. A plain read's `ReadOptions` has no `limit`.

## `Page`

`{ readonly entries: ReadonlyArray<Entry>; readonly next: Option<Revision> }`: what a step's read answers.

- `entries` holds at most one page of the stream's entries after the revision asked for, of the types asked for,
  oldest first. A page is the same size as a page of a plain read: 2 entries at the default limit.
- `next` is the revision to read after next, or none once the page reaches the stream's head.
- `limit` counts the rows the read takes before it keeps the types asked for. So a page may hold no entries and still
  have a `next`, when none of the rows it took has one of those types.

## `Head`

`{ readonly revision: Revision; readonly position: Position }`: a stream's newest entry's revision and its position in
the log. A stream with no entry has `{ revision: 0, position: 0 }`.

## `Transaction`, a step's handle

The handle a step gets. Each call answers at once, from the log as the step has left it so far, so a step sees its own
appends.

| Call                            | Type                                                                            | Answers                                              |
| ------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `read(stream, after, options?)` | `(string, Revision, StepReadOptions?) => Page`                                  | One page of entries, and where the next page starts. |
| `get(stream, id)`               | `(string, EntryId) => Option<Entry>`                                            | The entry with that id, or none.                     |
| `head(stream)`                  | `(string) => Head`                                                              | The stream's head.                                   |
| `append(stream, id, entry)`     | `(string, EntryId, NewEntry) => Result<Placed, BadEntry \| TooBig \| IdReused>` | The append's answer as a value.                      |

- `tx.append` takes no `expectedRevision`. A resend inside answers the first `Placed`, also of an entry the same step
  appended.
- The handle works only while the step runs. A call after the step returned throws an `Error` naming the call.
- A `read` answers one page. A step that needs the rest reads again after the page's `next`, until it is none. Each
  read sees the stream as the step has left it, its appends made between two pages included. See
  [Run a transaction](../how-to/run-a-transaction.md#read-a-long-stream-in-a-step).
- A `read` with an `after` that is no revision, a `types` that is no non-empty list of text, or a `limit` that is no
  whole number from 1 throws an `Error` naming `after`, `types` or `limit`, so the transaction dies naming it. Options
  that cannot be read throw an `Error` naming `options`.
- A stream name or id the checks refuse reads nothing: `get` answers none and `head` `{ revision: 0, position: 0 }`.
- A refused admission inside `tx.append` throws the `AdmissionRefused` itself. It is never a value of the `Result`. See
  [`LedgerAdmission`](./LedgerAdmission.md).

## `Step<A>`

`(tx: Transaction, prefix?: Prefix) => A extends PromiseLike<unknown> ? never : A`. A step that answers a `Promise` is no step, so its
answer type is `never`. A helper that takes a step and hands it on to `transaction` types its parameter with this.

## `Prefix`

`prefix(stream)` returns `{ ledger, committed }`: a key for this one provider, and the stream's revision before this
transaction, even after the step has appended. A step that works something out from a stream may keep it for the next
transaction, under that key and up to that revision, and then read only what follows. Rows above `committed` are the
step's own and are lost if it throws, so never keep them. The function expires when the step returns. A step called
without it reads the whole stream. An admission gets the same one.

## `followByWaiting(ledger)`

`(ledger: Pick<RemoteLedger["Service"], "read" | "wait">) => (stream: string, after: Revision) => Stream<Entry, Failure>`: the
`follow` of any ledger that can read and wait, for a provider written outside the package. It reads the stream past the
last revision it gave (`after` at first), waits until the stream grows past it, then reads again, until its caller stops
it. It sends a read no types, so it never fails `EmptyTypes`. Every provider in the package and `stub` follow with it;
only a connection through `@kalfa/ledger/transport`, to the Ledger object or to `serve`, has its follows pushed.
