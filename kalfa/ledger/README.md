# @kalfa/ledger

The Ledger: an append-only log of entries kept in named streams. The package holds the shapes every user of the Ledger types against, the errors it
answers with, the memory ledger (`@kalfa/ledger/memory`), the SQLite ledger (`@kalfa/ledger/sqlite`), the Ledger in a Durable Object of its own
(`@kalfa/ledger/cloudflare`), the remote ledger over a connection to the app (`@kalfa/ledger/transport`) and the laws every provider passes
(`@kalfa/ledger/test`) (https://github.com/kamp-us/tea-fabrika/issues/2082). The words are in [`GLOSSARY.md`](./GLOSSARY.md).

It imports one other package of this repository, `@kalfa/diagnostics`, for the hidden cause its failures hold (`Hidden.Cause`), and no Node module and no telemetry. Its other dependency is a hash, `fast-sha256`, used in one file.
The SQLite ledger's one driver that is no part of Node, `better-sqlite3`, is an optional peer: only an app that makes one loads it.
`@kalfa/ledger/cloudflare` reaches the platform through its own module, `cloudflare:workers`, which workerd gives, and nothing of Alchemy (decision 0110). Transport, `@kalfa/transport`, is an optional
peer: only `@kalfa/ledger/transport` imports it, and no other file of the Ledger does.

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
  `type` is one of them. It is a non-empty list, or it is left out: a read that asks for types and names none fails as `EmptyTypes`, which keeps no entry, so it is no refusal. Options sent past the types
  whose read throws die naming `options`, in a plain read and in a step's. A read takes its entries from storage one page at a time, each page only when its
  caller pulls, so a read of a big stream holds one page, not the stream. A page holds as many entries as fit 4 MB at the entry size limit, from 1 to 256:
  2 at the default limit. The read gives the stream as it stood at its first page and stops at that head; an entry appended while it runs is in the next read.
  A failure of the storage on a later page ends the read with that failure, after the entries it already gave. Its one `ledger.read` span lasts the read's
  whole life and counts the entries it gave.

- **`wait(stream, after)`** answers a revision past `after` once the stream has grown past it, at once when it already has. See [Waits and lists](#waits-and-lists).
- **`streams(prefix)`** is a stream of the names of the streams that hold an entry and start with `prefix`, each once, in no promised order.
- **`transaction(step)`** runs a plain function on the log and keeps its appends together. See [A transaction](#a-transaction).

The `RemoteLedger` is the same Ledger without `transaction`, as a client reaches it over a connection (decision 0076): `append`, `read`, `wait` and `streams`,
with the Ledger's types. A package's read code asks for it, so it runs the same in the app and in a command, and `(yield* RemoteLedger).transaction` does not
compile. Every layer that gives the Ledger gives the `RemoteLedger` too, as the same ledger.

What an app adds around the calls: [stamps](#stamps) fill slots of each entry's metadata on the caller's side, and [admissions](#admissions) let each
entry in or refuse it inside the append.

An entry's `type` is open text its writer picks. It is not a `_tag`, which is one name out of a fixed set that Effect writes (see Entry type in `GLOSSARY.md`).

A body and every slot of metadata are JSON (`Schema.Json`), so a body typed as a TypeScript `interface` does not compile, since an interface has no index
signature. A caller encodes its value with its own schema first, such as `Schema.toCodecJson`.

## Waits and lists

```ts
const nextResult = (after: Revision) =>
  Effect.gen(function* () {
    const ledger = yield* RemoteLedger;
    const grown = yield* ledger.wait("ci/results", after); // at once, or once ci/results is past `after`
    const names = yield* Stream.runCollect(ledger.streams("ci/")); // each name once, in no promised order

    return { grown, names };
  });
```

- **A wait answers only after the keep.** It answers a revision `r` with `after < r <= head`, once an entry past `after` is kept, by a plain append or by a
  transaction that returned. An append to another stream (one whose name starts with this one's, too), a refused append, a resend and a transaction that threw
  answer no wait. The answer may be any revision past `after` up to the head, so a caller reads from `after` to see what came.
- **An append never waits on a reader, and runs no reader's code.** A woken wait goes on in its own fiber, after the append has answered.
- **A wait ends otherwise only when its caller interrupts it.** A caller that must not wait long bounds it with `Effect.timeout`. A wait on a stream name no append
  would take waits until it is interrupted, as such a name reads nothing. An `after` that is no revision, sent past the types, dies with a defect naming `after`.
- **`streams(prefix)` compares text, character by character.** `%`, `_`, `*`, `?`, `[`, `.` and `\` are plain characters, letter case counts, and the empty prefix
  lists every stream. A stream exists once it holds an entry: one whose every append was refused is never listed. A list takes its names from storage one page
  at a time, each page only when its caller pulls, so a list of many streams holds one page of names, not all of them. A page of names is the same size as a
  page of a read, since a name counts toward an entry's bytes: 2 names at the default limit. The list gives the log as it stood at its first page: a stream
  made while it runs is in the next list, and a stream appended to while it runs is given once. A failure of the storage on a later page ends the list with
  that failure, after the names it already gave. A prefix with a lone surrogate lists nothing, since no stream name holds one; a prefix that is no text, sent
  past the types, dies with a defect naming `prefix`. The order is no promise, so a caller that needs one sorts.

## A transaction

`transaction(step)` runs `step(tx)` once, on the log, and answers what the step returns, as an `Effect<A, Refusal | Failure>`. The step is a plain function, never
an `async` one and never one that answers an `Effect`. While it runs, no other append or transaction runs, so what it reads is still true when it appends.

```ts
const found = (person: string) =>
  Effect.gen(function* () {
    const ledger = yield* Ledger;

    return yield* ledger.transaction((tx) => {
      if (tx.head("project/p1/founders").revision > 0) {
        return { founded: false }; // somebody was first
      }

      const placed = tx.append("project/p1/founders", EntryId.make(`founder-${person}`), { type: "Founded", body: { person } });

      if (Result.isFailure(placed)) {
        throw placed.failure; // a thrown refusal: nothing is kept, and the transaction fails with it
      }

      return { founded: true };
    });
  });
```

- **The handle `tx`** has four calls, each answering at once, from the log as the step has left it so far, so a step sees its own appends: `read(stream, after, options?)`
  (a plain list of entries, as a read gives them), `get(stream, id)` (an `Option<Entry>`), `head(stream)` (a `Head`, `{ revision, position }`: the newest entry's revision
  and its position in the log) and `append(stream, id, entry)` (a `Result<Placed, BadEntry | TooBig | IdReused>`). `tx.append` takes no `expectedRevision`: nothing else
  appends while the step runs, so the step reads the head itself. A resend inside answers the first `Placed`, also of an entry the same step appended.
- **The head of a stream with no entry** is `{ revision: 0, position: 0 }`: a step tests one number, and hands `revision` to an `expectedRevision` outside as it is.
- **A step gives up by throwing.** Its appends are kept only when it returns. A thrown `Refusal` fails the transaction with that refusal, so a step that reads
  a refused `tx.append` and throws it passes the refusal on. Anything else thrown is a defect and dies with what was thrown. Nothing is kept in either case.
- **A step is synchronous.** The handle works only while the step runs: a call after the step returned throws an `Error` naming the call. A step that answers a
  `Promise` or an `Effect` dies with a defect that says a step is synchronous, and keeps nothing; the types refuse a step that answers a `Promise`. A helper that
  takes a step and hands it on types it `Step<A>`, the root's name for a step's type.
- **A step may not call the ledger it runs in.** A plain `append` or `transaction` of the same ledger, run while a step runs (through `Effect.runSync`, say), dies
  with a defect that says a step may not call the ledger, and the transaction around it dies too, keeping nothing. Without that, the inner append would answer
  `Placed` and then be lost when the step's own keep wrote over it. The step uses its handle.
- **A bad part inside a step throws.** A `read` with an `after` that is no revision, or a `types` that is no non-empty list of text, throws an `Error` naming `after`
  or `types`, so the transaction dies naming it. An empty `types` outside is a typed `EmptyTypes` instead. A stream name or id the checks refuse reads nothing:
  `get` answers none and `head` `{ revision: 0, position: 0 }`.
- **The span** is one `ledger.transaction`, with `messaging.system.name` `kalfa.ledger` and `messaging.operation.name` `transaction` and no operation type, since none
  of the messaging types fits a transaction. `messaging.batch.message_count` is the entries it kept (a resend and a refused append count none). A transaction
  that gave up sets `error.type` to the thrown refusal's `_tag`, or `_OTHER` for a defect, and ends failed. No stream, id, body or metadata goes on it, and the
  appends inside make no `ledger.append` span. Every append of a transaction takes the one clock reading made when it began.
- **A `RemoteLedger` has no `transaction`** (a step cannot cross a wire); the providers that run where the log is (the memory ledger, SQLite, an object) do.

## Stamps

A stamp fills one slot of every entry's metadata, on the caller's side, before the Ledger sees the entry. Each package owns one slot and fills it; the
Ledger reads no slot. The code name is `LedgerMiddleware`, after Effect's `RpcMiddleware`.

```ts
import { Context, Effect, Layer, Option } from "effect";
import { EntryId, Ledger, LedgerMiddleware } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";

class Asker extends Context.Service<Asker, { readonly name: string }>()("app/Asker") {}

// A package declares its tag: the slot's name, and what its layer needs.
class AskerStamp extends LedgerMiddleware.Service<AskerStamp, { requires: Asker }>()("app/AskerStamp", { slot: "asker" }) {}

// Its layer: an Effect read once per call, in the caller's context, that answers the slot's value for each entry.
const asker = LedgerMiddleware.layer(AskerStamp, Effect.map(Effect.service(Asker), (who) => () => Option.some(who.name)));

// The app wraps its Ledger with the stamps it wants, in its order.
const ledger = LedgerMiddleware.wrap(AskerStamp).pipe(
  Layer.provide(MemoryLedger.layer()),
  Layer.provide(asker),
  Layer.provide(Layer.succeed(Asker, Asker.of({ name: "the app" }))), // leave this out and the program does not compile
);

// A route says who asked around its handler; the caller's context wins over what the layer holds.
const post = Effect.gen(function* () {
  const ledger = yield* Ledger;

  return yield* ledger.append("bot/actions", EntryId.make("comment-1"), { type: "CommentPosted", body: { issue: 2411 } });
}).pipe(Effect.provideService(Asker, Asker.of({ name: "board-token" })));
// kept metadata: { asker: "board-token" }
```

- **A tag** is a class made by `LedgerMiddleware.Service<Self, { requires }>()(id, { slot })`. `slot` is a static of the class, and `requires` is the
  service its layer needs, in the types only. Its service is `{ fill }`: an `Effect` that cannot fail and needs nothing, of a function from an entry to
  its slot's value, some JSON or none. A package encodes its value with its own schema first, as for a body, and decodes `entry.metadata[Tag.slot]` with
  it on the way back.
- **`layer(tag, fill)`** gives the tag's layer. `fill` may need only what the tag declares, and the layer needs exactly that, so an app that leaves out a
  stamp's layer, or what that layer needs, does not compile. Each call runs `fill` in the caller's context merged over the layer's, so a service the caller
  provides around a call wins. The span the layer was built in is left out, so `Effect.currentSpan` is the caller's span, and none for a call with none.
- **`wrap(...tags)`** is a `Layer<Ledger | RemoteLedger>` over a `Ledger`, one stamped service under both keys: every `append`, and every `tx.append` inside
  a `transaction`, carries each tag's slot, so read code that asks for the `RemoteLedger` behind it is stamped too. The fills run once per call, in the order
  given, before the call: once for a plain append and once for a whole transaction, however many appends its step makes. Each tag's function is handed the
  entry as stamped so far. `read`, `wait` and `streams` are not touched. Two tags with one slot, or one tag twice, die when the layer is built, naming the slot.
- **`wrapRemote(...tags)`** is a `Layer<RemoteLedger>` over a `RemoteLedger` alone, for a client that reaches the Ledger only over a connection: every
  `append` carries each tag's slot, by the same fills and the same check of the slots, and it needs no Ledger.
- **A slot belongs to its stamp.** What a writer sent under a stamp's slot is replaced, and removed when the stamp answers none, so a forged value never
  rides through. Every other slot the writer sent stays as it was, and the type and body are not touched.
- **The caller's entry is read once**, as step 3 of an append reads it. An entry that is no plain object of `type`, `body` and maybe `metadata` is handed
  on as it came. The metadata is read once, as step 6 reads it, and the stamps set their slots on the plain record that read gives. Metadata step 6 would refuse goes on, unstamped, with the type and body as read and metadata the Ledger refuses, so the Ledger refuses it naming its part, as it does with no stamp, and never reads the caller's entry again.
- **The Ledger checks the stamped entry.** The size counts the stamps' bytes, a resend compares the type and body only (metadata takes no part), and the
  entry keeps its first metadata.
- **A fill that dies, or a function that throws,** is a defect of its package: the call dies and keeps nothing, and a transaction keeps none of its step's
  appends.
- **No span of its own.** A stamped append is the provider's one `ledger.append` and a stamped transaction its one `ledger.transaction`. The fills run
  before the inner call, outside its span, so a trace stamp records the writer's span, and the `ledger.append` span is that span's child. No slot's value
  goes into a span, a log line or a refusal.
- **`stamp(tag)`** is one tag's stamp, read now, an `Effect<Stamp>` with `Stamp` the plain `(entry: NewEntry) => NewEntry`: for a package that builds an
  entry by hand, or a test.

## Admissions

An admission is a rule a package or the app adds that lets an entry in or refuses it, inside the append. Every admission must let the entry in. What an
admission appends, such as a quota's charge, is kept with the entry or not at all. The code name is `LedgerAdmission`; CI's word for its own check is
seating, not admission.

```ts
import { Context, Layer, Result } from "effect";
import { defaults, EntryId, LedgerAdmission } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";

// A package declares its admission: a plain Effect tag whose service is { admit }.
class Quota extends Context.Service<Quota, LedgerAdmission.LedgerAdmission>()("app/Quota") {}

// Its layer, plain Effect: admit is synchronous, and gets the entry on its way in and the append's handle.
const quota = Layer.succeed(Quota, Quota.of({
  admit: (entry, tx) => {
    if (!entry.stream.startsWith("bot/")) return Result.void;

    const next = tx.head("quota/bot").revision + 1;

    if (next > 100) return Result.fail("the bot used its 100 actions");

    const charged = tx.append("quota/bot", EntryId.make(`charge-${next}`), { type: "Charged", body: { stream: entry.stream } }); // runs no admission

    return Result.isFailure(charged) ? Result.fail(`the charge was refused: ${charged.failure._tag}`) : Result.void;
  },
}));

// The app hands the provider's layer its list, in its order. Leave out an admission's layer and the program does not compile.
const ledger = MemoryLedger.layer(defaults, [Quota]).pipe(Layer.provide(quota));
// The 101st bot append fails as AdmissionRefused { admission: "app/Quota", reason: "the bot used its 100 actions" } and keeps nothing.
```

- **A tag** is a plain `Context.Service<Self, LedgerAdmission.LedgerAdmission>`, keyed as a package keys its tags (`"@kalfa/<package>/<file>.<Name>"`). Its
  service is `{ admit }`, and its layer is plain `Layer.succeed` or `Layer.effect`: there is no tag maker and no layer helper. `admit` is called on the
  service, so a class whose `admit` is a method reading `this` works as written.
- **`admit(entry, tx)`** is synchronous and answers a `Result`: `Result.void` lets the entry in, and `Result.fail(reason)` refuses it. `entry` is an
  `Incoming`: the stream, id, type, body and metadata the entry will be kept with, read back from the checked text, and a new copy for each admission, so no
  admission can change what is kept or what the next one sees. It has no revision, position or arrival yet: an admission runs before the entry has a place,
  and what it appends is placed first (the plan's doubt D1, `.kalfa/quests/kalfa-ledger-2085-PLAN.md`).
- **The list is the layer's second parameter**, `layer(settings, [A, B])`, a `Layer<Ledger | RemoteLedger, never, A | B>`: the app gives each admission's layer, so one left
  out does not compile. The admissions run in the list's order, and the order changes only which refusal comes back. A list that holds one tag twice dies
  when the layer is built, naming the key. An empty list, or none, admits every entry and changes nothing.
- **Every admission runs on every entry** a writer appends, plain or inside a transaction's step, whatever its metadata says. It reads its own slots as the
  entry will be kept with them, after the stamps. The Ledger itself reads no slot.
- **The id and the checks come first.** An entry that steps 1 to 8 refuse, a resend, a reused id and a moved head (steps 9 and 10) answer before any admission
  runs, so nothing is charged twice, and a writer that must read again hears it before any rule spends work on an entry that cannot be kept.
- **The handle `tx`** is the step's handle: `read`, `get`, `head` and `append`, on the log as it is without the entry, with the charges of the admissions before
  it in this append. An admission's append runs steps 1 to 10 and no admission. Each admission gets its own handle, which works only while its `admit` runs:
  a call after it returned throws an `Error` naming the call. An append to the stream being admitted throws, and breaks the admission whatever it then answers.
- **The first refusal stops.** No later admission runs, and the append fails as `AdmissionRefused { admission, reason }`, with the tag's key and the reason,
  keeping nothing, the earlier admissions' charges included. A later append takes the position it would have had if the refused one had never run.
- **A reason is short text a person reads.** It holds no body or metadata, as no refusal does: a package that wants a code word makes its reason that word.
- **Inside a step**, a refused `tx.append` throws the `AdmissionRefused` itself: it is never a value of the `Result`, which carries only `BadEntry`, `TooBig` and
  `IdReused`. The transaction fails with that refusal and keeps nothing, also when the step catches it: every later call of the handle throws an `Error`, and
  the step's answer is dropped (the plan's doubt D3). An admission inside a step sees the step's earlier appends.
- **A broken admission** is a defect of its package: one that throws (a thrown refusal too, since an admission refuses by its answer), answers no `Result` of
  text (a `Promise`, an `Effect`, `undefined`, an object shaped as one), appends to the stream it admits, or calls the ledger it runs in, also when it
  catches what that call throws. The append dies with a defect that names the admission, and keeps nothing; inside a step, the transaction dies, also when
  the step catches. Each part of an answer is read once: a reason that is text when read and something else after is a refusal with that first text.
- **A tag whose key is no text**, made past the types, dies when the layer is built, showing what it got, as a tag given twice does.
- **No span of its own.** An admission and its appends make no span. A refused append's `ledger.append` span sets `error.type` `AdmissionRefused` and
  `kalfa.ledger.admission` to the key, ends failed, and has no answer, revision or position; a refused transaction's `ledger.transaction` span sets the same
  two. A broken one sets `error.type` `_OTHER`. The reason goes into no span and no log line: it is a package's text, and the refusal carries it to the caller.
  A transaction's `messaging.batch.message_count` counts its charges, since they are entries.
- **For a provider:** `internal/admissions.ts` holds step 11 and `internal/provider.ts` calls it for every provider: `ready(settings, admissions)` reads the
  list once when the layer is built, and each append runs the admissions between `decide` and its keep, on the provider's own draft. A provider gives only a
  synchronous view of its storage (see [For a provider](#for-a-provider)).

## Entry ids

An `EntryId` is 1 to 255 characters of letters, digits, `-`, `_`, `.` and `:`. Another package's own id is this type under its own name, with no mapping:
`export type ReplyId = EntryId`. An `EntryName` is a fixed word, 1 to 209 characters of letters, digits, `-` and `_`.

`child(name, parent)` builds one id from another, so one act can append several entries. For a name and a parent of their types it never fails. It gives `<name>:<parent>` when that is 255
characters or fewer, and `<name>.h:` and the parent's SHA-256 in base64url (43 characters, no padding) when it is not. A plain id's text before its first `:`
is its name and a hashed one's is `<name>.h`; no name holds `.`, so the two never meet. For that, `child` reads both arguments as their types before it
joins them: a name that holds `.` or `:`, or a parent that is no `EntryId`, sent past the types, throws the `SchemaError` of the decode, joined short or long.

## Errors

A refusal says the Ledger will not keep this entry, and a failure says it could not answer. Each is a `Schema.TaggedError`, so it crosses a wire as data, and so does an `Exit` that failed with one.

- **Refusals**, as `Refusal`: `BadEntry` (says which part was bad, never its content), `IdReused`, `TooBig` (the bytes and the limit), `AdmissionRefused`
  (the admission's key and its reason as text),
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

`@kalfa/ledger/memory` gives `layer(settings?, admissions?)`, a new, empty Ledger kept in the process, for tests and small tools, with the app's
[admissions](#admissions) in their order. `limits.bytes` defaults to 2,000,000. A setting the schema refuses, such as `0`, `1.5` or `NaN` sent past the types,
dies with a defect naming `limits.bytes` when the layer is built. Each build of the layer starts empty.

It keeps each entry's body and metadata as JSON text, as a SQLite row will, and parses them again on the way out, so a caller that changes what it sent or what
it read changes nothing kept. Its whole state is one value, changed by one `SubscriptionRef.modify` for each append and for each whole transaction, so the decision and the keep are one step,
and a state is published only once it is kept: a transaction publishes once, when it keeps, and never its draft. A wait reads the published states in its own
fiber and takes one turn of the scheduler before it answers, so the caller's code after a wait never runs inside the append that woke it. It logs nothing and
raises no `Failure`: nothing in memory can fail to answer. One build gives the Ledger and the `RemoteLedger`, one service under both keys. The admissions run
inside the modify, on a draft, so their charges are kept with the entry or not at all.

`read` takes its entries when it runs, so an append made while a caller consumes the stream is not in it. A stream name that no append would take reads
nothing. A bad `after` or a bad `types` sent past the types dies with a defect naming `after` or `types`.

## The SQLite ledger

```ts
import { DatabaseSync } from "node:sqlite";
import Database from "better-sqlite3";
import { Effect, Layer } from "effect";
import { defaults, EntryId, Ledger } from "@kalfa/ledger";
import * as SqliteLedger from "@kalfa/ledger/sqlite";

// The app owns the database and its file; the ledger gets the database. `Quota` and `quota` are the admission above.
const app = SqliteLedger.layer(SqliteLedger.fromNodeSqlite(new DatabaseSync("app.db")), defaults, [Quota]).pipe(Layer.provide(quota));
const spans = SqliteLedger.layer(SqliteLedger.fromBetterSqlite3(new Database("spans.db")));

// Two ledgers in one app: each part is handed its own.
const program = Effect.gen(function* () {
  const ledger = yield* Ledger;

  return yield* ledger.append("ci/requests", EntryId.make("req-1"), { type: "Requested", body: { commit: "abc" } });
}).pipe(Effect.provide(app));
// Placed { revision: 1, position: 1 }, and the row is in app.db, never in spans.db
```

- **`layer(database, settings?, admissions?)`** is a Ledger on a database, given as the Ledger and the `RemoteLedger`, with the app's admissions in their
  order. Building it makes its one table, `ledger_entries`, when there is none, and keeps what the database holds, so a file closed and opened again reads as
  it did. A bad setting or a tag given twice dies as the memory ledger's does. A database that throws while the table is made fails the build with
  `StorageFailed`.
- **A `Database`** is what the ledger reaches: `run(query, params)` runs one statement and answers its rows at once, and `transaction(body)` runs `body` as one SQLite
  transaction, committing when it returns and rolling back when it throws. One that answers a Promise or no list, or runs a body more than once, is no
  `Database`: the types refuse it, and one sent past the types dies when the layer is built, saying the database is synchronous. An async SQLite such as D1
  does not fit. A database whose text is not UTF-8 dies when the layer is built, naming UTF-8, since a list compares UTF-8 bytes.
- **Two adapters** make one: `fromNodeSqlite(db)` takes a `node:sqlite` `DatabaseSync`, and `fromBetterSqlite3(db)` a `better-sqlite3` `Database`. Each is typed
  by the few calls it makes, so `/sqlite` imports no driver, and each prepares a statement once per database. Any other synchronous SQLite fits the database in
  a few lines of the caller's.
- **One SQLite transaction per write.** An append, its admissions and their charges are one `transaction` of the database, and so is a whole transaction's step, every
  append and admission inside it. A refusal of steps 1 to 8 reaches no database at all, and a read, a wait and a list run with no transaction.
- **The ledger never opens or closes the database.** The app owns it, its file and its life.
- **Two failures the memory ledger never has.** A throw from the database is `StorageFailed`, and a row that does not read back (a body that is no JSON,
  metadata that is no record, an id that is no `EntryId`, an empty type, a revision of 0) is `BadRow`, each holding the thrown value as its hidden cause. A
  failure keeps nothing: the transaction rolls back, also when the step or an admission caught what the handle threw, and a wait is not woken. A bad row fails
  only the call that decodes it: a read of its stream, a resend of its id, a step that reads it, also when it catches. A call's span sets `error.type` to the
  failure's tag and ends failed, and no span or rendering of the failure shows its cause.
- **Odd text is plain text.** `streams(prefix)` compares UTF-8 bytes, so `%`, `_`, `*`, `?`, `[` and a NUL in a name are plain characters, as they are in
  the memory ledger.
- **A wait hears its own build.** Each build has its own gate, statement cache and count of kept changes, so two layers on two databases share nothing, and a
  step of one may append to the other. Two builds over the *same* database are not supported: each would hear only its own appends in `wait`, and nothing
  catches it.
- **Reads and lists are paged.** A read takes one page of its stream's entries in each `SELECT`, and a list one page of names, walked in UTF-8 byte order
  after the last name it gave.
- **The encoding is checked without a pragma.** The build reads the byte length of the text `a` (1 in UTF-8, 2 in UTF-16), the very compare a list makes,
  since a Durable Object's SQLite refuses `PRAGMA encoding`.

### For a provider

`internal/provider.ts` builds the Ledger for every provider: the five calls and their spans, the gate, the step runner, the handle and the admissions' place
in an append, so each provider's spans have the same names and attributes. A provider gives a `Book`: `atomically(body)` runs `body` on a `Draft` as one
atomic change, kept when it answers a success and dropped when it answers a failure; `look(body)` runs `body` on the storage as kept; and `grown` says when an
atomic change kept an entry. A `Draft` is the storage seen synchronously (`get`, `head`, `entries`, `last`, `keep`, `names`), and a call of it may throw only a
`Failed` holding the failure: the core records the first one, lets no later Draft call reach the storage, and the atomic change fails with it, keeping nothing. The core checks a stream name and an id
before any Draft call, so a value past the types never reaches a provider. The memory ledger is a Draft over its one state, and the SQLite ledger a Draft over
its statements.

## The Ledger on Cloudflare

```ts
import { Context, Effect, Layer, Scope } from "effect";
import { defaults, EntryId, RemoteLedger, Revision } from "@kalfa/ledger";
import { LedgerObject, Reader, stub, Waker } from "@kalfa/ledger/cloudflare";

// The app's class: export it from the Worker and bind it as a SQLite Durable Object. It runs the Ledger and nothing of any program (decisions 0076 and 0090).
// Its Waker, made from the Worker's env, reaches a parked wait's reader object by name; an app with several reader classes routes by the name.
export class WorkspaceLedger extends LedgerObject(defaults, {
  admissions: { list: [Quota], layer: quota },
  waker: (env: Env) => Waker.layer((reader, call) => Effect.tryPromise(() => env.PROGRAMS.getByName(reader).woken(call))),
}) {}

// A program's object, elsewhere in the Worker: a reader, built once under its own name, and a `woken` method that hands each wake to it.
const reader = yield* Layer.buildWithScope(Reader.layer(ctx.id.name), Scope.makeUnsafe());
const woken = (call: unknown) => Context.get(reader, Reader.Reader).woken(call); // the class's method

// It reads, decides, and appends once (decision 0090).
const takeover = Effect.gen(function* () {
  const ledger = yield* RemoteLedger;
  const head = yield* ledger.wait("program/p1/journal", Revision.make(0)); // parked in the Ledger object until a wake, or the recheck

  return yield* ledger.append("program/p1/journal", EntryId.make("takeover-7"), { type: "TookOver", body: {} }, { expectedRevision: head });
}).pipe(Effect.provide(stub(env.WORKSPACE_LEDGER, "app").pipe(Layer.provide(Layer.succeedContext(reader)))));
// Placed, or RevisionConflict decoded across the object call: never Unreachable, never BadRow
```

The Ledger object is the Durable Object the Ledger runs in, apart from every program. The package gives its whole class, and the stub every other object
reaches it through. It uses the platform's own module and types only, so an app on the platform's own tools and an app on Alchemy use it the same way.

- **`LedgerObject(settings, { admissions?, waker })`** is the class an app extends. Its admissions are one value, a `list` and the `layer` that gives its
  services, so the two cannot be mismatched. `waker(env)` gives the app's `Waker` from the Worker's env; it is required, since a parked wait no wake reaches
  would end only at its recheck (an app with no reader passes `Waker.layer(() => Effect.void)`). Each object builds the Ledger on its own storage in its
  constructor, for its life, and answers four prototype methods: `append`, `read`, `wait` and `streams`, the platform's own calls. The class has no other
  public member, so no step and no `transaction` cross. Settings that do not hold, a `limits.bytes` above `ROW_LIMIT` (2,000,000, the platform's row limit)
  included, and a list holding a tag twice throw from the constructor, so the object refuses to start and no table is made. An entry of exactly `ROW_LIMIT`
  counted bytes fits one row.
- **`layer(state, settings?, admissions?)`** is the full Ledger on a Durable Object's own SQLite (`ctx.storage`), through `/sqlite`, under both keys: the
  platform's `sql.exec` and its `transactionSync`, with the app's admissions and its `ParkedWaits`; it asks for the app's `Waker`. `state` is the object's
  `ctx`, or anything with its `storage` and `waitUntil`. **`serve`** gives the four `Calls` from it. An app that writes its own class builds these two. A
  parked wait is one row of a second table, `ledger_parked`, one per reader and stream with the lower `after`. After an append or a transaction that
  succeeded, the rows whose stream grew past their `after` are taken out in one transaction of their own, and each is handed to the `Waker` as one wake,
  through the platform's `waitUntil`: the write answers without waiting on any wake. A wake that fails, dies or hangs past its timeout is dropped, and so is
  a take-out that fails: each leaves only a `ledger.wake` span, and the reader's recheck catches the lost wake. A row that does not read back is taken out
  and dropped on its own span (`BadRow`), and the other rows are still woken.
- **The calls.** Each takes a plain record and answers a promise of data. An append and a wait answer an `Exit` written by an Effect schema, a refusal, a
  failure and a defect included. A read and a list answer a byte stream of JSON lines, the last line the end when it failed. So no call ever fails across the
  platform, except one that is not the wire's shape, which rejects naming the call. A failure's cause crosses as `<redacted>`, so no storage error's text
  leaves the object. A wait answers at once: `Ready` with the head when the stream is past `after`, or `Parked`, keeping its reader's row. Nothing is left
  running in the object, so it can sleep, and the row is kept across its sleep. A wait's call names its reader; one that is no name rejects naming the call.
- **`Waker.layer(send, { timeout? })`** is the usual `Waker`: `send(reader, call)` reaches the reader's object by name, bounded by `timeout` (10 seconds when
  left out). The call is the stream and the head when the wake was taken, a hint only.
- **`Reader.layer(name)`** is this object as a reader of the Ledger, built once per object under its own name; a name no append would take as a stream's dies
  naming `reader`. The object's class has a `woken(call)` method that hands what crossed to the reader's `woken`, which drops a call that is no wake.
- **`stub(namespace, name, { recheck? })`** is the `RemoteLedger` and the `ParkedWaits` every other object gets, and asks for that object's `Reader`:
  `namespace.getByName(name)` on each call, where `namespace` is the platform's namespace of the app's class as it is. It checks each append by steps 1 to 7
  before it sends it (so an entry the Ledger refuses never crosses, and `TooBig` stays the object's, since only it knows its limit) and runs the read, wait
  and list guards with the Ledger's own texts. It decodes each answer: one that does not decode, a read or a list whose answer is no stream, or a line that
  is no JSON, fails `BadRow`; a call whose promise rejected, and a read or a list whose body broke, fail `Unreachable`, each with what went wrong as a hidden
  cause. A body is read whatever its chunk edges. A wait that is parked waits for a wake of its stream to its `Reader`, or for `recheck` (20 seconds when
  left out), and then asks the Ledger object again: a wake is a hint, and the answer is always the object's own. It listens for the wake before its call
  goes, so a wake that comes before the parked answer is not lost. Its `ParkedWaits` sends one call and answers `Ready` or `Parked`, for a reader that must
  not hold a fiber.
- **Spans.** Each stub call ends one span, `ledger.<call>`, of kind `client`, with `rpc.system.name` `workers_rpc`, `rpc.method` `Ledger/<call>`,
  `server.address` the object's name, and `error.type` when it failed (`_OTHER` for a defect). A read's and a list's span lasts their stream, and a wait's
  covers every call it made. It holds no stream, id, type, body or metadata. Each call record carries the span's W3C `traceparent`, so the Ledger object's own
  spans, which hold the names, are its children; with tracing off, a record carries none, and a `traceparent` that does not parse leaves the object's span a
  root. In the Ledger object, a parked wait's `ledger.wait` span holds `kalfa.ledger.reader` and `kalfa.ledger.answer` (`ready` or `parked`), and each wake
  is one `ledger.wake` span with the reader, the stream and the revision, in the trace of the call that wrote, with `error.type` when the wake failed
  (`TimeoutError` for one past its timeout).
- **What only a real deploy shows.** Local workerd runs every object of a Worker on one thread: an append to the Ledger object waits while another object of
  the Worker spins, and answers once the spin ends (probe R4, law C7). Whether production keeps a spinning object off the Ledger's thread is not measured
  here. Whether the Ledger object really sleeps with a parked wait is not seen by any law: the local runtime does not show eviction, so the laws show the two
  things sleep needs, no call held and nothing lost with the object's memory. A read takes a whole stream into the object's memory (128 MB), as above.

The laws run twice: on a stand-in of the platform's storage and object call in Node, on every pull request (`Object.test.ts`, `Stub.test.ts`,
`Class.test.ts`, with `cloudflare:workers` aliased to a stand-in in `vitest.config.ts`), and on real workerd under Alchemy's local dev, which deploys the
test Worker only (`Probe.integration.test.ts`, `Laws.integration.test.ts`, `pnpm --filter @kalfa/ledger test:integration`), never on a
laptop. The parked waits' own laws are `Parked.test.ts` and `StubWait.test.ts`.

## The Ledger over a connection

```ts
import { Effect, Layer } from "effect";
import { Socket } from "effect/socket";
import { Format } from "@kalfa/transport";
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import * as LedgerTransport from "@kalfa/ledger/transport";

// `signedIn` is the Socket layer the send helper signed in, `appLedger` the app's own Ledger layer, `socket` the connection the gateway hands over.

// The command's half, away from the app: a RemoteLedger over a socket the app's gateway already signed in.
const declare = Effect.gen(function* () {
  const ledger = yield* RemoteLedger;

  return yield* ledger.append("incidents/i-7", EntryId.make("declare-01"), { type: "Declared", body: {} });
}).pipe(Effect.provide(LedgerTransport.layer("app").pipe(Layer.provide(Layer.merge(signedIn, Format.layerJsonRpc)))));
// Placed, a refusal or a failure, as the app's own Ledger answered it; Unreachable once the connection is gone

// The app's half, beside the app's Ledger: it answers every call on the connection the gateway hands it.
const logs = LedgerTransport.Logs.layer({ app: appLedger, spans: MemoryLedger.layer() });
const answering = LedgerTransport.serve.pipe(Effect.provide(Layer.mergeAll(logs, Format.layerJsonRpc, Layer.succeed(Socket.Socket, socket))));
```

The remote ledger over a connection is two halves on one wire, so a command that runs away from the app reads and appends to the app's log as code in the
app does (decisions 0076 and 0081). The wire is Transport's own frames.

- **`layer(log)`** is the command's half: the `RemoteLedger` over a socket that is already signed in. Signing in is the app's hello, so the code that
  connects maps its own failure to `Unreachable`. The half names its log once, in its first frame: `"app"`, the app's own log, or `"spans"`, the span log
  (decision 0079). Building it fails `Unreachable` when that frame cannot be written. Each call runs the Ledger's own checks first, as the stub does, so an
  entry the Ledger refuses never crosses. Calls run at the same time on one connection, so a wait never holds up an append. An answer that does not decode
  fails `BadRow`. Once the connection is gone, from either end and with any close code, every call waiting fails `Unreachable`, a read after the entries it
  already gave, and every later call fails at once. Interrupting a call, or stopping a read early, tells the app to stop it.
- **`serve`** is the app's half. It answers every call on the connection the gateway hands it, from `Logs`, against the log the connection named. A first
  frame that names no log ends the connection, with a `ledger.serve.refused` span event. A value with no `ref` is dropped, with a `ledger.serve.dropped` span
  event, except on the span log. Each event sits on a short `ledger.serve` span of its own and holds nothing of the value. `Logs.layer({ app, spans })` builds each log's layer once, so every connection reaches the same ledger, and the
  app's admissions and stamps run on a far append as on any other. `serve` never fails, and closing the connection stops every call still running.
- **No flow control.** The app sends each entry of a read as its own frame, as fast as its pages come, so a client that reads a huge stream holds the frames it
  has not used yet. A reader that stops early stops the read in the app.
- **Spans.** Each call ends one span, `ledger.<call>`, of kind `client`, with `rpc.system.name` `kalfa_transport`, `rpc.method` `Ledger/<call>`, and
  `error.type` when it failed (`_OTHER` for a defect). A read's and a list's span lasts their stream. Its trace rides the call's frame, so the app's own
  `ledger.<call>` span is its child and the app's stamps see the command's trace. It holds no stream, id, type, body or metadata. On the span log neither half
  makes a `ledger.*` span, and no frame carries a trace.

- **A wait the far end parked.** `layer(log, { recheck })` asks a far wait again, under the same `ref`, at each `Wake { stream, revision }` the app sends
  for its stream, and at each `recheck` (`RECHECK`, 20 seconds, when left out). A wake is a hint: a lost one costs one recheck. Node's `serve` never parks,
  so asking again there runs one wait under that `ref` however often it is asked.
- **One step for both hosts.** What one frame's value does is one pure step, shared by `serve` and the Ledger object's class: before an `Open` only an
  `Open` of a served log is taken, and anything else ends the connection; after it a call runs, an `Interrupt` stops its `ref`, a value with a `ref` that
  is no call gets one defect answer, and anything else is dropped.

The laws run in Node on every pull request, both halves over Transport's memory pair (`src/transport/*.test.ts`).

### On the Ledger object's class

```ts
import { LedgerObject } from "@kalfa/ledger/cloudflare";
import * as MembershipLedger from "@kalfa/identity/ledger";

// The app's Worker routes a WebSocket upgrade to the object's own fetch: `env.LEDGER.getByName(name).fetch(request)`.
export class WorkspaceLedger extends LedgerObject(settings, {
  admissions: { list: [MembershipLedger.Admission], layer: MembershipLedger.admission },
  waker: (env: Env) => wakerOf(env),
  signIn: MembershipLedger.signIn,
}) {}
```

With `signIn`, the class serves the app's half itself, on the platform's own sockets, through Transport's gateway. With none, `fetch` answers 404 and no
socket is taken.

- **Sign-in.** A connection gets a challenge from `signIn.issue`, and its hello is checked by `signIn.check` against the Ledger the object runs beside,
  through the `RemoteLedger` only, so a check cannot run a transaction. A refused hello gets the app's refusal answer, then a close with 1000; a hello that
  does not fit closes with 4000 and the error's name. The challenge and the opened log live in the socket's note, so they outlive a sleep. A request with no
  `Upgrade: websocket` gets 426. `@kalfa/identity/ledger`'s `signIn` refuses `hands` (decisions 0076 and 0079).
- **Only the app's log.** The class serves `"app"`. An `Open` of the span log ends the connection with a `ledger.serve.refused` event.
- **A far wait holds nothing.** It parks one row under the connection's own reader, `@kalfa/ledger/connection/<id>`, and the frame ends; that reader's rows
  go when the connection ends, however it ends. The prefix is reserved: `Reader.layer` and a stub's wait call naming it die. Until the push to one
  connection lands, a connection's wake is dropped before the app's `Waker`, so a far wait on the class answers at its recheck.
- **Spans.** Each frame runs in Transport's `transport.serve` span, and a call's `ledger.<call>` span is its child, in the command's trace.

The class's connection laws run in Node on Transport's stand-in object (`Connections.test.ts`); C11 to C13 run them on workerd through a real WebSocket.

## One append, step by step

Every provider keeps this order, and `internal/checks.ts` holds it as two pure functions, `check` (steps 1 to 8) and `decide` (steps 9 and 10), and
`internal/admissions.ts` holds step 11 (`run`), so no provider writes it again. The first refusal wins, and a refused append keeps nothing.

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
11. The admissions run, in the app's order, on the log as it is without this entry (see [Admissions](#admissions)). The first refusal is `AdmissionRefused`
    with its key and reason, and keeps nothing, the earlier admissions' charges included. A broken admission dies. An empty list skips this step.
12. Otherwise the entry is kept at the revision after the head and the position after the log's, after the admissions' charges, and `arrivedAt` is the Ledger's
    clock, never lower than the last one.

## The laws every provider passes

`@kalfa/ledger/test` gives `transactions`, `spans` and `stamps`, which take a `Subject` (how to make an empty ledger of the provider's kind with some
settings, given as the Ledger and the `RemoteLedger`) and the number of runs and the time limit of each law, and `suite`, `waits` and `streams`, which take a
`RemoteSubject` (the same, given as the `RemoteLedger` alone, as a client over a connection or a stub has it; every `Subject` is one). `suite` holds the behavior laws (revisions and positions, reads, the clock, the size limit, resends, reused ids, the
expected revision and the two callers at one head, and that no refusal holds a body or metadata). Each group lives in a file of its own under `src/laws/`. `waits`
holds the laws of a wait (at once when past, only once grown, many at once, no reader's code inside an append, its guards), and `streams` those of a list
(each matching name once, only kept streams, its guards). `transactions` holds the laws of a transaction, and that both keys of one build are one ledger (a step sees its own appends, all or nothing, inside answers as outside, a step is synchronous, the guards of a read, two callers founding one stream), which a provider with a `transaction` passes. `spans` holds the span and log laws, which a provider that
makes its spans on the Ledger's own side runs apart. `stamps` holds the laws of stamps (two slots filled, read once in the caller's context, nothing in the ledger reads a slot, resends, the trace slot, spans, and a wrong build), and wraps the subject's ledger itself, so every provider runs it unchanged. `admissions` holds the laws of admissions (every admission in order, a refusal
undoes everything, an admission's append runs none, the id and the checks first, every entry, inside a step, the handle, broken admissions, and what an
admission cannot change) and `admissionSpans` their span and secret laws; they take an `AdmissionSubject`, how to make the provider's ledger with some
settings and a list of admissions, and hand it the test admissions themselves. The tools they use, `vitest` and `@effect/vitest`, are optional peers of the package, loaded by this entry point only.

```ts
LedgerTest.suite("memory", { ledger: (settings) => MemoryLedger.layer(settings) }, { runs: 200, timeout: 60_000 });
LedgerTest.transactions("memory", { ledger: (settings) => MemoryLedger.layer(settings) }, { runs: 200, timeout: 60_000 });
LedgerTest.spans("memory", { ledger: (settings) => MemoryLedger.layer(settings) }, { runs: 200, timeout: 60_000 });
LedgerTest.waits("memory", { ledger: (settings) => MemoryLedger.layer(settings) }, { runs: 300, timeout: 60_000 });
LedgerTest.streams("memory", { ledger: (settings) => MemoryLedger.layer(settings) }, { runs: 300, timeout: 60_000 });
LedgerTest.stamps("memory", { ledger: (settings) => MemoryLedger.layer(settings) }, { runs: 200, timeout: 60_000 });
LedgerTest.admissions("memory", { ledger: (settings, admissions) => MemoryLedger.layer(settings, admissions) }, { runs: 300, timeout: 60_000 });
LedgerTest.admissionSpans("memory", { ledger: (settings, admissions) => MemoryLedger.layer(settings, admissions) }, { runs: 300, timeout: 60_000 });
```

## Spans

An append makes one span, `ledger.append`, also when it is refused, a transaction makes one, `ledger.transaction` (see above), and a read makes one, `ledger.read`, with the messaging names of OpenTelemetry
(`messaging.system.name` `kalfa.ledger`, `messaging.operation.name`, `messaging.operation.type`, `messaging.destination.name`, `messaging.message.id`,
`messaging.batch.message_count`) and `kalfa.ledger.*` for the rest (the entry's type, the expected revision, the bytes, the answer, the revision and position,
the limit, the actual revision, `after`, the types, and the admission that refused). An attribute is set only once the check for its value has passed, and `error.type` is the refusal's
`_tag` when the call failed. A stream name, an id and a type are names, so they go into spans, and no secret may be one; a body, metadata and a slot never do.
No log line holds them either. With the tracer off (`Effect.withTracerEnabled(false)`) no span is made.

A wait makes one span, `ledger.wait`, which lasts as long as the wait: `messaging.system.name` `kalfa.ledger`, `messaging.operation.name` `wait`,
`kalfa.ledger.after`, `messaging.destination.name` when the stream is a name an append would take, and `kalfa.ledger.revision`, the revision answered. An
interrupted wait ends its span interrupted. A list makes one, `ledger.streams`: `messaging.operation.name` `streams`, `kalfa.ledger.prefix` when the prefix is
text with no lone surrogate, and `kalfa.ledger.stream_count`, the names given. It lasts the list's whole life, whatever its pages, and a list its caller stops
early still ends it, counting the names of the pages it took. Neither has an operation type: a wait answers a revision and no message, and a
list of names is no messaging operation, so `receive` fits neither.
