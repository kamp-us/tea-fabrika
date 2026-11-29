# @kalfa/ledger

The Ledger: an append-only log of entries kept in named streams, read back by revision, waited on until a stream grows, and listed by name. The package holds the shapes every user of the Ledger types against, the errors it
answers with, the memory ledger (`@kalfa/ledger/memory`) and the laws every provider passes (`@kalfa/ledger/test`)
(https://github.com/kamp-us/tea-fabrika/issues/2082). The words are in [`GLOSSARY.md`](./GLOSSARY.md).

It imports one other package of this repository, `@kalfa/diagnostics`, for the hidden cause its failures hold (`Hidden.Cause`), and no Node module and no telemetry. Its other dependency is a hash, `fast-sha256`, used in one file.

## The calls

```ts
import { Effect } from "effect";
import { EntryId, EntryName, Ledger, Revision, child } from "@kalfa/ledger";

const request = EntryId.make("req-7f3a"); // the writer makes the id, always

const program = Effect.gen(function* () {
  const ledger = yield* Ledger;

  const placed = yield* ledger.append(
    "ci/requests",
    request,
    { type: "Requested", body: { commit: "abc123" } },
    { expectedRevision: Revision.make(0) }, // kept only while the stream is empty
  );

  const owed = child(EntryName.make("owed"), request); // "owed:req-7f3a", pure

  return { placed, owed, read: ledger.read("ci/requests", Revision.make(0), { types: ["Requested"] }) };
});
// the append is an Effect<..., Refusal | Failure>, and the read a Stream<Entry, EmptyTypes | Failure>, with the Ledger in their requirements
```

- **`append(stream, id, entry, options?)`** answers a `Placed`, the revision and position the entry was given. There is no append without an id:
  a writer that lost its answer sends the same entry again and gets the first answer. `options.expectedRevision` is the revision of the head the writer
  read, `0` for an empty stream. Left out, there is no check.
- **`read(stream, after, options?)`** is a stream of the entries with a revision above `after`, oldest first, once. `options.types` keeps the entries whose
  `type` is one of them. It is a non-empty list, or it is left out: a read that asks for types and names none fails as `EmptyTypes`, which keeps no entry, so it is no refusal.

- **`wait(stream, after)`** answers a revision past `after`: at once when the stream is already past it, else once an append takes it past. It is an
  `Effect<Revision, Failure>` that ends when it answers or when its caller interrupts it, so a caller bounds it with `Effect.timeout`. The answer is the revision of the
  stream's head when the wait saw it past `after`, so a `read` of the stream after `after` holds it. A wait finishes only once the entry is kept, and an append
  never waits on a reader: no code of a waiter runs inside an append. A wait on one stream does not finish for an append to another, nor for an append that keeps
  nothing (a resend, a refusal). A stream name that no append would take never grows, so its wait ends only when it is interrupted.
- **`streams(prefix)`** is a stream of the names of the streams that hold an entry and start with `prefix`, each once, in no promised order. The empty prefix
  gives every stream. A prefix is text, not a pattern: `%`, `_`, `*` and `.` mean themselves, and letter case counts. A stream whose every append was refused holds no entry and is never listed. A prefix
  with a lone surrogate starts no stream name, so it lists nothing.

A bad `after` or `prefix` sent past the types dies with a defect that names it, as a bad `after` of a `read` does.

## The RemoteLedger

`RemoteLedger` is the Ledger as a client reaches it over a connection: `append`, `read`, `wait` and `streams`, with the same types as the Ledger's, and no
`transaction`. A package's read code asks for it, so the code runs in the app and in a command alike, and a call of `transaction` on it does not compile. The
`Ledger`'s own type is written as `RemoteLedger["Service"]` and what the Ledger adds, so the two cannot drift. Every provider gives both services from one build, as one ledger:
an entry appended through either is read, waited for and listed through the other.

An entry's `type` is open text its writer picks. It is not a `_tag`, which is one name out of a fixed set that Effect writes (see Entry type in `GLOSSARY.md`).

A body and every slot of metadata are JSON (`Schema.Json`), so a body typed as a TypeScript `interface` does not compile, since an interface has no index
signature. A caller encodes its value with its own schema first, such as `Schema.toCodecJson`.

## Entry ids

An `EntryId` is 1 to 255 characters of letters, digits, `-`, `_`, `.` and `:`. Another package's own id is this type under its own name, with no mapping:
`export type ReplyId = EntryId`. An `EntryName` is a fixed word, 1 to 209 characters of letters, digits, `-` and `_`.

`child(name, parent)` builds one id from another, so one act can append several entries. For a name and a parent of their types it never fails. It gives `<name>:<parent>` when that is 255
characters or fewer, and `<name>.h:` and the parent's SHA-256 in base64url (43 characters, no padding) when it is not. A plain id's text before its first `:`
is its name and a hashed one's is `<name>.h`; no name holds `.`, so the two never meet. For that, `child` reads both arguments as their types before it
joins them: a name that holds `.` or `:`, or a parent that is no `EntryId`, sent past the types, throws the `SchemaError` of the decode, joined short or long.

## Errors

A refusal says the Ledger will not keep this entry, and a failure says it could not answer. Each is a `Schema.TaggedError`, so it crosses a wire as data, and so does an `Exit` that failed with one.

- **Refusals**, as `Refusal`: `BadEntry` (says which part was bad, never its content), `IdReused`, `TooBig` (the bytes and the limit), `AdmissionRefused`,
  `RevisionConflict` (the revision expected and the head's now).
- **`EmptyTypes`**, the one error of a read of its own: it asked for entries by type and named no type. It is neither a refusal nor a failure.
- **Failures**, as `Failure`: `Unreachable`, `BadRow` and `StorageFailed`. Each holds its cause as `Hidden.Cause` of `@kalfa/diagnostics`, a `Redacted` in memory, since a driver's own error can quote a row:
  make it with `Redacted.make(cause)`, read it on purpose with `Redacted.value(error.cause)`. In JSON a failure is its tag and its cause written as the
  text `<redacted>`, and it reads back with an empty hidden cause: a wire carries that a cause was held and never what it was.

No error carries a body or metadata. A package above wraps the unions as its own errors, `class ChatUnavailable { reason: Failure }` and `class ChatRefused { reason: Refusal }`, each with
`override readonly cause = this.reason`, so a printed error and a failed span's exception name the failure or the refusal, and it needs no list of its own. Only the Ledger says `Unreachable`.

## Settings

`Settings` is `{ limits: { bytes } }`, the most bytes one entry counts, and `defaults` holds 2,000,000, a Cloudflare object's row limit. The package imports no
settings engine, so the app that puts the Ledger together reads the value through its own settings and hands it to a provider's layer.

## The memory ledger

`@kalfa/ledger/memory` gives `layer(settings?)`, a new, empty Ledger kept in the process, for tests and small tools. `limits.bytes` defaults to 2,000,000. A
setting the schema refuses, such as `0`, `1.5` or `NaN` sent past the types, dies with a defect naming `limits.bytes` when the layer is built. Each build of
the layer starts empty. It gives both the `Ledger` and the `RemoteLedger`, from one build.

It keeps each entry's body and metadata as JSON text, as a SQLite row will, and parses them again on the way out, so a caller that changes what it sent or what
it read changes nothing kept. Its whole state is one value, a `SubscriptionRef`, changed by one `SubscriptionRef.modify` for each append, so the decision and the keep are one step. Each waiting caller is a subscriber of that ref, so it is woken only after the keep, and by its own fiber: no reader's code is part of an append. It logs
nothing and raises no `Failure`: nothing in memory can fail to answer.

`read` takes its entries, and `streams` its names, when it runs, so an append made while a caller consumes the stream is not in it. A stream name that no append would take reads
nothing. A bad `after` or a bad `types` sent past the types dies with a defect naming `after` or `types`.

## One append, step by step

Every provider keeps this order, and `internal/checks.ts` holds it as two pure functions, `check` (steps 1 to 8) and `decide` (steps 9 and 10), so no provider writes it again. The first
refusal wins, and a refused append keeps nothing.

1. The stream is non-empty text with no lone surrogate, else `BadEntry` for the `stream`.
2. The id is an `EntryId`, else `BadEntry` for the `id`.
3. The entry is a plain object whose own keys are `type`, `body` and maybe `metadata`, else `BadEntry` for the `entry`.
4. The type is non-empty text with no lone surrogate, else `BadEntry` for the `type`.
5. The body is JSON, else `BadEntry` for the `body`.
6. The metadata is a record of JSON, and the text kept for it reads back as a record (a value that changes as it is read is refused here, never kept as text that kills a later read), else `BadEntry` for the `metadata`.
7. `expectedRevision`, when given, is a `Revision`, else `BadEntry` for the `expectedRevision`.
8. The entry counts the stream, id, type, body and metadata as UTF-8 text, and the count is at most `limits.bytes`, else `TooBig` with the count and the limit.
9. The stream holds this id: with the same type and an equal body (as parsed JSON, so key order and `-0` do not matter) the answer is the first `Placed` and
   nothing is kept; with another type or body it is `IdReused`. Metadata takes no part. This runs before step 10, so a writer that lost its answer is never refused
   by its own entry, even with a stale `expectedRevision`.
10. `expectedRevision` is given and is not the stream's head revision: `RevisionConflict` with the revision expected and the head now. The Ledger never tries again on its own.
11. Otherwise the entry is kept at the revision after the head and the position after the log's, and `arrivedAt` is the Ledger's clock, never lower than the last one.

## The laws every provider passes

`@kalfa/ledger/test` gives `suite` and `spans`, which take a `Subject` (how to make an empty ledger of the provider's kind with some settings) and the number of
runs and the time limit of each law. `suite` holds the behavior laws (revisions and positions, reads, the clock, the size limit, resends, reused ids, the
expected revision and the two callers at one head, waits, lists, the one ledger under both services, and that no refusal holds a body or metadata). `spans` holds the span and log laws, which a provider that
makes its spans on the Ledger's own side runs apart. The tools they use, `vitest` and `@effect/vitest`, are optional peers of the package, loaded by this entry point only.

```ts
LedgerTest.suite("memory", { ledger: (settings) => MemoryLedger.layer(settings) }, { runs: 200, timeout: 60_000 });
LedgerTest.spans("memory", { ledger: (settings) => MemoryLedger.layer(settings) }, { runs: 100, timeout: 60_000 });
```

## Spans

An append makes one span, `ledger.append`, also when it is refused, a read makes one, `ledger.read`, a wait makes one, `ledger.wait`, that lasts as long as the wait, and a list makes one, `ledger.streams`, with the messaging names of OpenTelemetry
(`messaging.system.name` `kalfa.ledger`, `messaging.operation.name`, `messaging.operation.type`, `messaging.destination.name`, `messaging.message.id`,
`messaging.batch.message_count`) and `kalfa.ledger.*` for the rest (the entry's type, the expected revision, the bytes, the answer, the revision and position,
the limit, the actual revision, `after`, the types, the `prefix` and the `stream_count`, the count of names a list gave). A wait's `messaging.operation.type` is `receive`, and a list has none, since listing names is no messaging operation. An attribute is set only once the check for its value has passed, and `error.type` is the refusal's
`_tag` when the call failed. A stream name, an id and a type are names, so they go into spans, and no secret may be one; a body, metadata and a slot never do.
No log line holds them either. With the tracer off (`Effect.withTracerEnabled(false)`) no span is made.
