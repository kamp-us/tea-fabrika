Plancheck-Version: 3

# Plan: @kalfa/ledger, the ledger on a synchronous SQLite (ticket 2087)

This is the kalfa packages (`kalfa/`), new work, in `kalfa/ledger` only. It is not today's frozen version, and today's
referee in `next/packages/libfabrika/src/ledger/` is read as source material and not changed (issue 1866). The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2087. Its blockers landed: 2085 (admissions, https://github.com/kamp-us/tea-fabrika/pull/2705)
and 2086 (wait, streams and `RemoteLedger`, https://github.com/kamp-us/tea-fabrika/pull/2690). Issue 2088 (the Durable
Object class and its stub) comes after and is out of scope.

This pull request adds `@kalfa/ledger/sqlite`: `SqliteLedger.layer(database, settings?, admissions?)` over a small
synchronous port, `Database`, with two adapters that take a `node:sqlite` `DatabaseSync` and a `better-sqlite3`
`Database`. To keep one copy of the protocol, it first moves the Effect side of the memory ledger (spans, the gate, the
step runner, the admissions' place in an append) into `internal/provider.ts`, as 2085's plan asked
(`.kalfa/quests/kalfa-ledger-2085-PLAN.md`, Findings). Each provider then gives only a synchronous view of its own
storage. One pull request, four slices, about 1,000 product lines touched (of which about 450 move out of
`MemoryLedger.ts`).

Words: `kalfa/ledger/GLOSSARY.md` (log, stream, entry, revision, position, head, append, read, wait, transaction, step,
admission, remote ledger, refusal, failure) and the Shared names, `kalfa/GLOSSARY.md`. One new word, **database**, below.

```ts
// The whole idea, a sketch. Calls named here were read in effect 4.1.3 and @types/node 26.6.6; nothing was type-checked.
import { DatabaseSync } from "node:sqlite";

import { defaults, EntryId, Ledger } from "@kalfa/ledger";
import * as SqliteLedger from "@kalfa/ledger/sqlite";
import Database from "better-sqlite3";
import { Effect, Layer } from "effect";

// The app owns the database and its file; the ledger only gets the port.
const app = SqliteLedger.layer(SqliteLedger.fromNodeSqlite(new DatabaseSync("app.db")), defaults, [
  Quota,
]);
const spans = SqliteLedger.layer(SqliteLedger.fromBetterSqlite3(new Database("spans.db")));

// Two ledgers in one app: each part is handed its own (decision 0063's separate span log).
const program = Effect.gen(function* () {
  const ledger = yield* Ledger;
  return yield* ledger.append("ci/requests", EntryId.make("req-1"), {
    type: "Requested",
    body: { commit: "abc" },
  });
}).pipe(Effect.provide(app));
// Placed { revision: 1, position: 1 }, and the row is in app.db, never in spans.db
```

## Doubts

None under 80%. The two lowest calls, each with its doubt:

- **D1, the shared provider core (80%).** Moving the memory ledger's Effect side into `internal/provider.ts` is a larger
  diff than writing a second copy in `SqliteLedger.ts`. I lean to the move: two copies of about 450 lines of span and
  guard logic would drift, and the ticket's spans criterion ("the same names and attributes as the memory ledger") is
  then held by construction, not by review. The memory ledger's laws are the safety net: slice 1 changes no law. The
  lead may prefer slice 1 as its own pull request; it lands whole either way.
- **D2, reads take the whole stream at once (80%).** `read` answers every matching row in one `SELECT`, as the memory
  ledger takes its whole slice. Paging needs the count before the span ends (`messaging.batch.message_count`) and an
  upper bound at the head so the read stays a snapshot. That is real work and belongs with 2088, where an object's
  memory is small. Logged under Findings.

## Searched first

- `rg -il "sqlite|synchronous|optional peer" .kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks`: 0048 (an
  adapter is an entry point; a vendor's SDK is an optional peer), 0061 (CI on the ledger, nothing on storage), the
  patterns `effect-platform-wrapped-once.md`, `effect-errors-keep-their-cause.md`, `effect-services-and-layers.md`,
  `effect-pure-domain-returns-result.md`, `effect-tests-run-in-it-effect.md`.
- `rg -il "diagnostics|kalfa package"`: 0084 (Diagnostics imports no kalfa package), 0088, `kalfa/AGENTS.md` ("The Ledger
  imports Diagnostics for `Hidden.Cause` and no other kalfa package"), and `layer-rules.json` row `kalfa-ledger`
  (`"imports": ["kalfa-diagnostics"]`).
- Decisions 0047, 0048, 0063, 0076, 0078, 0090, 0098, read whole.
- Code read on main at `1265256`: all of `kalfa/ledger/src` (`MemoryLedger.ts`, `internal/checks.ts`,
  `internal/admissions.ts`, `internal/spans.ts`, `Ledger.ts`, `Errors.ts`, `Entry.ts`, `LedgerAdmission.ts`, `Settings.ts`,
  `Package.test.ts`, `MemoryLedger.test.ts`, the subject types and B4 in `LedgerTest.ts`), `README.md`, `GLOSSARY.md`, and
  today's referee: `next/packages/libfabrika/src/Sql.ts`, `ledger/NodeSqlite.ts`, `ledger/LedgerSql.ts`,
  `ledger/RefereeSql.ts`, `ledger/internal/ledgerStore.ts`, the `crypto` reason in `ledger/Ledger.ts`.
- Issue 2708 (timeouts, B4 among them), open, no pull request yet.

### What "it imports no kalfa package" means

Settled from the code and the decisions, not a question. The ticket's line predates the Diagnostics edge: `Errors.ts`
imports `@kalfa/diagnostics/Hidden` for every failure's cause, `kalfa/AGENTS.md` ranks the Ledger "just above
Diagnostics", and `layer-rules.json` lets `kalfa-ledger` import `kalfa-diagnostics` and nothing else. So it means:
**`/sqlite` adds no kalfa package to the Ledger's imports.** It imports `effect` and the Ledger's own files; Diagnostics
reaches it only through `Errors.ts`, as it reaches `/memory`. The package keeps exactly its one kalfa dependency (P1), and
`pnpm lint:layers` holds the edge (L1). Permissions' "its `/memory` entry point imports no kalfa package" in
`kalfa/AGENTS.md` reads the same way. 90% sure.

## How others do it

- **EventStoreDB** keeps each event's stream revision and its commit position in the whole log, and an append with an
  expected revision is one atomic write (decision 0090 cites it). This ledger already has both numbers, the right way
  round; today's referee had them swapped (`rev` was the log's place and `pos` the stream's, `ledgerStore.ts`).
- **Marten** (event store on Postgres) keeps one events table with a global sequence as the primary key and a unique
  `(stream_id, version)`; an append is one database transaction. The table below is that shape on SQLite.
  (Recalled, not looked up.)
- **Drizzle** ships one entry point per driver (`drizzle-orm/better-sqlite3`, `drizzle-orm/bun-sqlite`,
  `drizzle-orm/durable-sqlite`) because each imports its driver. Here no adapter imports its driver: each is typed by the
  few calls it makes, so both live in `/sqlite` and neither driver loads unless the caller made one. (Recalled.)
- **Effect SQL** has `@effect/sql-sqlite-node` and friends, all asynchronous: a client call is an `Effect`. A ledger
  transaction is a synchronous step (decision 0078, "this holds while the append stays synchronous"), so Effect SQL does
  not fit, as today's `NodeSqlite.ts` already notes.
- **Erlang/OTP**: one process owns a table and serializes every write to it (a `gen_server` over `ets` or `dets`). Here
  the one JavaScript thread and a synchronous port give the same: nothing else runs between `BEGIN` and `COMMIT`.
- **better-sqlite3** (docs/api.md, read): `transaction(fn)` rolls back when `fn` throws and rethrows; a transaction
  called inside another becomes a savepoint; `.immediate` begins with `BEGIN IMMEDIATE`; `.all()` is "only on
  statements that return data", and `.reader` says whether one does. Version 13.2.0 on npm ships prebuilt N-API binaries
  for linux, darwin and win32 (`prebuilds/*.node`, read from the tarball list), so it installs with no compiler on Node 26.
- **node:sqlite** (`@types/node` 26.6.6, read): `DatabaseSync` has `prepare`, `exec`, `close`, `isOpen`, `isTransaction`;
  `StatementSync.all(...params)` works on any statement. No transaction helper, so the adapter writes
  `BEGIN IMMEDIATE`/`COMMIT`/`ROLLBACK` as today's `nodeSql` does, rolling back only while `isTransaction`, since SQLite
  undoes some failures itself.
- **Cloudflare's Durable Object SQL** (recalled; `developers.cloudflare.com` is not reachable from this session):
  `ctx.storage.sql.exec(query, ...bindings)` answers a cursor, `BEGIN` is refused, and `ctx.storage.transactionSync(fn)`
  runs `fn` as one transaction. The port below fits it with no change; 2088 writes that adapter.

## The shape

### The port and the entry point

```ts
// kalfa/ledger/src/SqliteLedger.ts, the `@kalfa/ledger/sqlite` entry point. A sketch.

/** A value the ledger binds or reads: it writes text and whole numbers only. */
export type Value = string | number | null

/**
 * A synchronous SQLite, as the SQLite ledger reaches it. `run` runs one statement and answers its rows, at once;
 * `transaction` runs `body` as one SQLite transaction, committing when it returns and rolling back when it throws, then
 * throwing again. Anything may throw: the ledger answers `StorageFailed`. An async SQLite (D1) does not fit: its `run`
 * answers a Promise.
 */
export interface Database {
  readonly run: (query: string, params: ReadonlyArray<Value>) => ReadonlyArray<Readonly<Record<string, unknown>>>
  readonly transaction: <A>(body: () => A) => A
}

/** What the node:sqlite adapter calls, so this file imports no Node module: a `DatabaseSync` fits it (Q3). */
export interface NodeSqlite {
  readonly prepare: (query: string) => { readonly all: (...params: ReadonlyArray<Value>) => ReadonlyArray<unknown> }
  readonly exec: (query: string) => void
  readonly isTransaction: boolean
}

/** What the better-sqlite3 adapter calls: a `better-sqlite3` `Database` fits it (Q3). */
export interface BetterSqlite3 {
  readonly prepare: (query: string) => {
    readonly reader: boolean
    readonly all: (...params: ReadonlyArray<Value>) => ReadonlyArray<unknown>
    readonly run: (...params: ReadonlyArray<Value>) => unknown
  }
  readonly transaction: <A>(body: () => A) => { readonly immediate: () => A }
}

export const fromNodeSqlite: (db: NodeSqlite) => Database        // statements prepared once per query text, per db
export const fromBetterSqlite3: (db: BetterSqlite3) => Database  // `.all()` for a reader, `.run()` else; `.immediate`

/**
 * A Ledger on `database`, given as the Ledger and the RemoteLedger, one service under both keys, with the app's
 * admissions in their order. Building it makes the table when there is none and keeps what the database holds. A bad
 * setting or a tag given twice dies naming it, as the memory ledger's does; a database that throws while the table is
 * made fails the build with `StorageFailed`; a port that answers no list, or a Promise, dies saying the port is synchronous.
 */
export const layer: <const Admissions extends ReadonlyArray<AnyAdmission> = readonly []>(
  database: Database,
  settings?: Settings,
  admissions?: Admissions,
) => Layer.Layer<Ledger | RemoteLedger, StorageFailed, Admissions[number]["Identifier"]>
```

The ledger never opens or closes a database: the app owns it, its file and its life (as `NodeSqlite.ts` takes a
`DatabaseSync` today). No `bun:sqlite` adapter: nothing in CI runs Bun, and an adapter no law runs is not shipped. Its
`Database` fits the port in about ten lines of the caller's.

### The table

```sql
CREATE TABLE IF NOT EXISTS ledger_entries (
  position   INTEGER PRIMARY KEY,   -- the log's order; never reused
  stream     TEXT    NOT NULL,
  revision   INTEGER NOT NULL,
  id         TEXT    NOT NULL,
  arrived_at INTEGER NOT NULL,
  type       TEXT    NOT NULL,
  body       TEXT    NOT NULL,      -- JSON text, as checks.ts writes it
  metadata   TEXT    NOT NULL,      -- JSON text of a record
  UNIQUE (stream, revision),
  UNIQUE (stream, id)
) STRICT
```

`STRICT` keeps a value of the wrong storage type out of every column, so the decoder has fewer kinds of bad row to meet.
No `CHECK (json_valid(body))`: the checks already parse every body once, and the decoder holds the rest (Q6). The table
is made in the build, inside one `transaction`, not on a first call as today's referee does.

The statements, each a fixed text, so an adapter prepares each once:

| Draft call                                | Statement                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `found(stream, id)` and `get(stream, id)` | `SELECT * FROM ledger_entries WHERE stream = ? AND id = ?`                                              |
| `head(stream)`                            | `SELECT revision, position FROM ledger_entries WHERE stream = ? ORDER BY revision DESC LIMIT 1`         |
| `entries(stream, after)`                  | `SELECT * FROM ledger_entries WHERE stream = ? AND revision > ? ORDER BY revision`                      |
| `last()`                                  | `SELECT position, arrived_at FROM ledger_entries ORDER BY position DESC LIMIT 1`                        |
| `keep(row)`                               | `INSERT INTO ledger_entries (...) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`                                      |
| `names(prefix)`                           | `SELECT DISTINCT stream FROM ledger_entries WHERE substr(CAST(stream AS BLOB), 1, ?) = CAST(? AS BLOB)` |

`names` compares UTF-8 bytes, with the prefix's byte count from `TextEncoder`. For text with no lone surrogate (the
checks refuse those in names), a byte prefix is a character prefix. `LIKE` and `GLOB` read `%`, `_`, `*` and `?` as
wildcards, and `length()` stops at the first NUL, so neither may be used (class (c), Q10). The types filter of a read
runs in code on the decoded rows, as the memory ledger's `slice` does: no `IN` list of drawn text goes into SQL.

### One core, two views: `internal/provider.ts`

Today every protocol rule above the pure checks lives in `MemoryLedger.ts`: the spans of all five calls, the gate, the
step runner (`isPlainAnswer`, `Refused`, `Died`, the late-call guard), `enter` (steps 9 to 12 with the admissions) and the
handle. Slice 1 moves them, unchanged in behavior, into one internal module that builds the Ledger from a provider's
synchronous view of its storage:

```ts
// kalfa/ledger/src/internal/provider.ts. A sketch; names are internal and no caller sees them.

/** One entry as a provider keeps it: the body and metadata as JSON text. Moved from MemoryLedger.ts. */
export interface Kept { id; stream; revision; position; arrivedAt; type; body: string; metadata: string }

/**
 * A provider's storage, seen synchronously, inside one atomic call or one look. Each call answers at once. A call may
 * throw only a `Fault`: the provider has already said which failure it is.
 */
export interface Draft {
  readonly found: (stream: string, id: EntryId) => Checks.Found | undefined  // body parsed, for decide
  readonly get: (stream: string, id: EntryId) => Entry | undefined
  readonly head: (stream: string) => Head
  readonly entries: (stream: string, after: Revision) => ReadonlyArray<Entry>  // oldest first, parsed
  readonly last: () => { readonly position: Position; readonly arrivedAt: number }
  readonly keep: (kept: Kept) => void
  readonly names: (prefix: string) => ReadonlyArray<string>
}

/** What a Draft call throws when its storage failed or a row did not decode. */
export class Fault extends Data.TaggedClass("Fault")<{ readonly failure: Failure }> {}

/** How the core reaches a provider. */
export interface Book {
  /** Runs `body` on a draft as one atomic change: kept when it answers a success, dropped when it answers a failure. */
  readonly atomically: <A, B>(body: (draft: Draft) => Result.Result<A, B>) => Effect.Effect<Result.Result<A, B>, Failure>
  /** Runs `body` on the storage as it is kept, changing nothing. */
  readonly look: <A>(body: (draft: Draft) => A) => Effect.Effect<A, Failure>
  /** One value now, then one after each atomic change that kept an entry. A wait reads the head again on each. */
  readonly grown: Stream.Stream<unknown>
}

/** The Ledger, both keys, from a provider's book: every check, span, guard, admission and step rule lives here. */
export const make: (book: Book, settings: Settings, rules: ReadonlyArray<Admissions.Rule>) => Context.Context<Ledger | RemoteLedger>
```

- **The memory ledger** becomes a `Draft` over a mutable cell holding its immutable `State` (the `place`, `heldBy` and
  `toEntry` it has now), `atomically` is its one `SubscriptionRef.modify`, `look` is `SubscriptionRef.get`, and `grown`
  is `SubscriptionRef.changes`. Its Draft never throws. About 180 lines stay in `MemoryLedger.ts`.
- **The SQLite ledger** is a `Draft` over the port's statements above, decoding each row with a `Row` schema.
  `atomically` is `Effect.try(() => database.transaction(() => ...))`, where a failure answer throws an internal
  `Rollback` holding it, caught outside and answered as the failure; `look` runs `body` with no transaction (each look
  is one `SELECT`); `grown` is `SubscriptionRef.changes` of a count the layer bumps after each commit that kept an
  entry, once `transaction` has returned.
- **Which failure.** A Draft call wraps its own work: a `SchemaError` from a row or a body's parse throws
  `Fault(BadRow)`, anything else the port threw throws `Fault(StorageFailed)`, each with `Redacted.make(cause)`. A throw
  from the port's `transaction` itself (`BEGIN`, `COMMIT`) is `StorageFailed`.
- **A fault inside a step or an admission wins.** The core's handle wraps every Draft call: on a `Fault` it records the
  failure, closes the handle and throws on. The atomic call then answers that failure and keeps nothing, whatever the
  step or the admission did with the throw, caught it included, as an admission's refusal works today (`marked` in
  `MemoryLedger.ts`'s `run`). Order: a recorded fault, then an admission's refusal or break, then the step's own end.
- **Guards stay in front.** The core checks a stream with `Checks.isName` and an id with `Checks.isEntryId` before any
  Draft call, as `heldBy` and the handle's `get` do now, so a value past the types never reaches a bind (a Proxy would
  throw inside the port and be read as `StorageFailed`).
- **`checks.decide`** takes `Found.body` as parsed JSON, not text, so the one parse of a stored body is the Draft's and a
  bad one is `BadRow`. That is the only change to `internal/checks.ts`. `internal/admissions.ts` and `internal/spans.ts`
  do not change.

### Where an append sits in SQLite

```text
append(stream, id, entry, options)                    core, span ledger.append
  gate.entered()? die "may not call the ledger"       core
  Checks.check (steps 1 to 8)                         pure; refusal ends here, no SQL ran
  Clock.currentTimeMillis                             once
  book.atomically(draft =>                            database.transaction: BEGIN IMMEDIATE
    found, head        -> Checks.decide (9, 10)       2 SELECTs; resend or refusal: Result.fail, ROLLBACK, nothing written
    Admissions.run (11) on handles over the draft     each charge: its own decide + INSERT, inside the same transaction
    last, keep (12)    -> INSERT at head+1, last+1    arrivedAt = max(now, last.arrivedAt)
  )                                                   COMMIT, then the grown count goes up once
  annotate the answer; Placed                         core
```

A transaction is the same with the step between `BEGIN` and `COMMIT`: one port `transaction` for the whole step and every
admission of every one of its appends (Q11).

### Errors and spans

The SQLite ledger answers the same calls with the same types, and two more outcomes the memory ledger never has:
`StorageFailed` and `BadRow`. `read` and `streams` fail inside their `Stream`; `wait` fails as its `Effect`; `append` and
`transaction` fail with them beside the refusals. The span of a call that failed sets `error.type` to the failure's tag
and ends failed, with no attribute or event from the cause (Q7). The span names and every other attribute come from the
shared core, so they are the memory ledger's by construction, and the `spans` and `admissionSpans` suites prove it on
both drivers (Q1, Q2).

The ticket's "gone" list needs no new code: the reply-link (`bad_parent`), trace-id (`bad_trace`) and read-ahead
(`seen_ahead`) checks and the `crypto` failure were today's referee's, and this ledger never had them. They stay out
because A1 holds an entry to its eight keys, the stamp laws hold that the ledger reads no slot, and E1 holds `Failure` to
exactly three members.

### Two ledgers in one app

Each build holds its own gate, its own grown count and its own statement cache (the adapter's, per database), so two
layers on two databases share nothing (Q9). Each part of the app is handed its own with `Effect.provide`, as Telemetry
will hand its span log to its own sink: no second key is needed. Two builds over the _same_ database are not supported:
each would hear only its own appends in `wait`. That is written in the README and logged under Findings.

## One value traced: a bot's charged comment, on node:sqlite

The app has `SqliteLedger.layer(fromNodeSqlite(db), defaults, [Quota])` with the README's `Quota` admission. The
database holds 3 entries: `quota/bot` revisions 1 and 2 (positions 1, 2) and `bot/actions` revision 1 (position 3,
`arrived_at` 1,700,000,000,500).

1. `append("bot/actions", "comment-2", { type: "CommentPosted", body: { issue: 2411 } })`. The span opens with
   `messaging.operation.name` `append`.
2. The gate is closed; `check` passes; `bytes` is the UTF-8 count; the clock reads 1,700,000,000,400 (it moved back).
3. `database.transaction` runs `BEGIN IMMEDIATE`.
4. `found("bot/actions", "comment-2")`: no row. `head("bot/actions")`: `{ revision: 1, position: 3 }`. `decide` answers
   `Fresh { revision: 2 }`.
5. `Quota.admit` runs with a guarded handle. `tx.head("quota/bot")` is revision 2, so the next charge is 3, under the
   limit. `tx.append("quota/bot", "charge-3", ...)` runs `decide` and `INSERT` at revision 3, position 4.
6. `last()` is now position 4. `keep` inserts `bot/actions` revision 2 at position 5, `arrived_at` max(…400, …500) = …500.
7. `COMMIT`. The grown count goes 7 to 8; a wait on `bot/actions` after 1 reads the head in its own fiber, yields once
   and answers 2.
8. The span gets `kalfa.ledger.answer` `placed`, revision 2, position 5. The answer is `Placed { revision: 2, position: 5 }`.

Had `INSERT` in step 6 thrown (disk full), the Draft throws `Fault(StorageFailed)`, `transaction` rolls back the charge too,
the count does not move, the span sets `error.type` `StorageFailed`, and the next append gets position 4.

## Generators

Each id below is reached by at least one law's plant.

- **(a) a fault at every call.** A port wrapper over a real database whose `n`-th `run`, or its `transaction`, throws an
  `Error` whose message quotes a drawn secret (the existing `(y)` pieces). `n` runs over every call the operation makes,
  counted on a first clean run. Operations: a plain append; an append with an admission that charges; a resend; a
  transaction of 1 to 4 appends whose step lets the throw through; the same step catching every throw and returning; a
  read; a wait that is past; a wait that must grow; `streams`. Each passes every check before the fault, so the fault is
  the first thing wrong.
- **(b) a bad row.** One stored row changed by raw SQL after a good append, each within `STRICT`'s types so it reaches
  the decoder: a body that is no JSON (`{`), metadata that is no record (`[1]`, `null`, `"x"`, `5`), an id that is no
  `EntryId` (`a b`), an empty type, a revision of 0, an empty stream name; and two a port wrapper makes, a whole number
  read as a `bigint` and a body read as a `Uint8Array`. Beside it, a healthy stream. Reached through: a read of its
  stream, `tx.read` and `tx.get` in a step (caught or not), a resend of the bad row's id (its body is parsed for step 9).
- **(c) odd text.** Stream names and types that hold `\u0000` (at the start, middle and end), `%`, `_`, `*`, `?`, `[`,
  letters that differ only in case, and 2-, 3- and 4-byte characters; prefixes that end just before, on and after a NUL
  and after each multi-byte character. They pass every check (a name refuses only empty text and lone surrogates).
- **(d) a port past the types.** A `run` that answers a Promise, a `run` that answers an object that is no list, a
  `transaction` that answers a Promise, and one that runs `body` twice.
- **(e) a history, closed and opened again.** Drawn appends over 1 to 4 streams (some refused, some resends, some
  `expectedRevision`), 0 to 2 transactions, an admission that charges; then the database file closed and opened again,
  the clock set back by a drawn amount or forward; then more drawn appends. Real files in a temporary folder.
- **(f) two databases.** Drawn moves split over two layers on two databases, with the same stream names on both, waits
  open on both, and a step of the first that appends to the second through `Effect.runSync`.
- **(g) one transaction each.** Drawn sequences of plain appends, resends, refused appends, appends with zero to three
  charging admissions, and transactions, through a port wrapper that records each `transaction` call and each `run`
  inside or outside one.

## Laws

| Id  | Law                                                                                                                                                                                                                                                                                                                                                                                | Kind                                                                  | Inputs                            | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                    |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Every suite in `/test` (`suite`, `transactions`, `spans`, `waits`, `streams`, `stamps`, `admissions`, `admissionSpans`) passes on `SqliteLedger.layer(fromNodeSqlite(new DatabaseSync(":memory:")))`, with `wrap()` around it for `suite`, `transactions` and `spans` as the memory ledger runs them.                                                                              | test                                                                  | the suites' own generators        | Give an entry's position from its revision (A1); commit the admissions' charges in their own `transaction` before the entry's, so a refusal keeps the charge (the admissions suite's undo law); publish the grown count before `COMMIT` (W laws); list streams with `LIKE ? \|\| '%'` (N1). |
| Q2  | The same suites pass on `fromBetterSqlite3(new Database(":memory:"))`.                                                                                                                                                                                                                                                                                                             | test                                                                  | the suites' own generators        | Call `.all()` on every statement, a write too (every append fails, A1); run `body` directly and not inside `db.transaction(body)` (a thrown step keeps its appends, the T laws' all or nothing).                                                                                            |
| Q3  | A port whose `run` answers a Promise, or whose `transaction` does, is no `Database` and does not compile; `DatabaseSync` fits `NodeSqlite`, and `better-sqlite3`'s `Database` fits `BetterSqlite3`.                                                                                                                                                                                | type                                                                  | none: a type is one value         | Type `run` as answering `unknown`; widen `transaction` to `<A>(body: () => A) => A \| Promise<A>`; drop `isTransaction` from `NodeSqlite` while the adapter reads it (that one fails `tsc`).                                                                                                |
| Q4  | (d) Building on a port past the types dies with a defect that says the port is synchronous, and no ledger is given.                                                                                                                                                                                                                                                                | test                                                                  | (d)                               | No check of what `run` and `transaction` answer, so the build "succeeds" and the first append fails `StorageFailed` or hangs on a Promise.                                                                                                                                                  |
| Q5  | (a) A fault answers `StorageFailed` with the thrown error as its hidden cause, never a defect and never `BadRow`; it keeps nothing (the log read after through a healthy port is the log before, charges included); the grown count does not move; and the next append takes the next place. A step that catches the fault still fails the transaction, and its answer is dropped. | test                                                                  | (a), 100 runs                     | Let a step's catch swallow the fault (no record in the handle), so the transaction answers the step's value and keeps its earlier appends; map every throw to `BadRow`; read `last()` outside the transaction.                                                                              |
| Q6  | (b) A bad row fails the call that decodes it with `BadRow`, never a defect: a read of its stream fails inside the `Stream`, a step that reads it fails its transaction even when it catches, and a resend of its id fails the append. A read of the healthy stream still answers, and `wait` and `streams` (which decode no body) still answer.                                    | test                                                                  | (b), 100 runs                     | Parse a body with `JSON.parse` and no schema, so `[1]` metadata reaches the caller; map a `SchemaError` to `StorageFailed`; decode every row of the table on a read, so the healthy stream fails too.                                                                                       |
| Q7  | A failed call's span sets `error.type` to `StorageFailed` or `BadRow` and ends failed. No span attribute, span event or log line, and no rendering of the failure (`String`, `JSON.stringify`, `Inspectable`), holds the drawn secret from the port's error.                                                                                                                       | test                                                                  | (a) and (b), with the (y) secrets | Put `String(cause)` in an attribute; keep the cause as the raw error and not `Redacted.make`; let the `Effect.fn` span record the failure's cause as its exception event.                                                                                                                   |
| Q8  | (e) After the file is closed and opened again, every read gives what it gave before the close, a resend gets its first answer, the next append takes the revision after its stream's head and the position after the log's, and `arrivedAt` is never lower than the last one kept, the clock set back included.                                                                    | test                                                                  | (e), real files, 50 runs          | `CREATE TABLE` without `IF NOT EXISTS` (the reopen fails); keep the log's last position and arrival in the layer, starting at 0 at each build (a position is reused, `StorageFailed` on the primary key, or `arrivedAt` falls).                                                             |
| Q9  | (f) Two layers on two databases in one app keep apart: each database holds only its own ledger's entries (read through its own raw handle), each counts its streams and log from 1, a wait on one never answers for an append to the other, and a step of the first may append to the second.                                                                                      | test                                                                  | (f), 100 runs                     | Keep the gate, the grown count or the statement cache in the module and not in the build (the step's call to the second dies, a wait answers across, or one database's statement runs on the other).                                                                                        |
| Q10 | (c) Odd text round trips and lists: each name and type reads back exactly as sent, `streams(prefix)` gives exactly the names that start with the prefix, compared as text, and a read by types keeps exactly the entries of those types. Run on the memory ledger and both drivers.                                                                                                | test                                                                  | (c), 200 runs                     | List with `substr(stream, 1, length(?)) = ?` (a NUL cuts `length`); list with `LIKE`; compare a prefix with `instr`.                                                                                                                                                                        |
| Q11 | (g) Each call that writes makes exactly one port `transaction`, and every `run` it makes is inside it: a plain append, its admissions and their charges, and a whole transaction with every append and admission of its step. A refusal of steps 1 to 8 makes no `transaction` at all, and a read, a wait and a list make none.                                                    | test                                                                  | (g), 100 runs                     | Run the admissions in a second `transaction`; read `found` and `head` before `BEGIN`; open a `transaction` for a read.                                                                                                                                                                      |
| P1  | (amended) The manifest: the dependencies as now; the peers `effect` (required), `@effect/vitest`, `vitest` and `better-sqlite3` (each optional); `better-sqlite3` and `@types/better-sqlite3` as dev dependencies at exact versions; no optional dependency; and the exports `.`, `./memory`, `./sqlite`, `./test` and `./package.json`, each to a file that exists.               | test (the existing P1)                                                | none: the manifest is one file    | Make `better-sqlite3` a required peer; put it in `dependencies`; drop `./sqlite`; point it at a missing file; plus every plant P1 lists today.                                                                                                                                              |
| L1  | `/sqlite` adds no kalfa package: `SqliteLedger.ts` imports `effect` and the Ledger's own files.                                                                                                                                                                                                                                                                                    | lint (`pnpm lint:layers`, the existing `kalfa-ledger` row, unchanged) | none                              | Import `@kalfa/config` in `SqliteLedger.ts`: the layer check refuses an import its row does not list.                                                                                                                                                                                       |

B4 is not edited. It runs inside `suite` on both drivers as written. If B4 is slow on SQLite under turbo, the SQLite
call's own `runs` is set lower than the memory ledger's (a new call picks its own numbers; issue 2708's "do not cut
runs" is about the existing calls) and the times go in the pull request. The first runs: 100 for every suite, 60 s each.

### Each acceptance criterion and its law

| Criterion                                                               | Laws                                                    |
| ----------------------------------------------------------------------- | ------------------------------------------------------- |
| Every law in `/test` passes on node:sqlite and better-sqlite3           | Q1, Q2                                                  |
| A small synchronous port; D1 does not fit                               | Q3, Q4                                                  |
| A vendor's library is an optional peer, needed only where used          | P1; the adapters import nothing (Q3's structural types) |
| An append, its admissions and a transaction each one SQLite transaction | Q11, Q5                                                 |
| Entries survive close and reopen, on real files                         | Q8                                                      |
| Two ledgers on two databases, each provided only to its own users       | Q9                                                      |
| Reply-link, trace-id, read-ahead checks and `crypto` gone               | A1, the stamp laws and E1 on both drivers (Q1, Q2)      |
| `StorageFailed` for a throwing database, `BadRow` for a bad row         | Q5, Q6, Q7                                              |
| Spans: same names and attributes as the memory ledger                   | Q1, Q2 (`spans`, `admissionSpans`), Q7                  |
| It imports no kalfa package                                             | L1, P1                                                  |

No law here is host-only. `node:sqlite` and `better-sqlite3` run in the test process, and Q8's files live in a temporary
folder acquired in the test's scope (`Effect.acquireRelease` over `mkdtemp` and `rm`): no signal, no `launchctl`, no
Electron. Every new test file runs on the laptop and in CI.

## Is this a setting?

- The table's name: no. One ledger per database is the rule (two ledgers are two databases, the ticket's own words), so
  nothing picks it.
- Paging a read: not in this pull request (D2). When it comes, the page size is a constant with its why, not a setting:
  nobody tunes it per app.

## What fact is lost if it is not recorded now

Nothing of an entry: the row keeps all eight keys, and `bytes` and the head rebuild from the rows. The table's shape is
the one durable thing this pull request fixes; a later column is an `ALTER TABLE ... ADD COLUMN` with a default, and rows
written before it never had that fact. No such fact is known now: who wrote an entry and when on their own clock are
stamp slots in `metadata`, which is kept whole.

## Files

| File                                          | Change                                                                                                                                                                                         | Product lines expected |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/ledger/src/internal/provider.ts`       | new: `Kept`, `Draft`, `Fault`, `Book`, `make` (moved: the five calls' spans, `Gate`, `isPlainAnswer`, `Refused`, `Died`, the handle, `enter`, the step runner, `slice`; new: the fault record) | 520 (about 450 moved)  |
| `kalfa/ledger/src/MemoryLedger.ts`            | its Draft and Book over `State`, and `layer`                                                                                                                                                   | -560, leaves about 180 |
| `kalfa/ledger/src/internal/checks.ts`         | `Found.body` is parsed JSON                                                                                                                                                                    | 5                      |
| `kalfa/ledger/src/SqliteLedger.ts`            | new: `Value`, `Database`, `NodeSqlite`, `BetterSqlite3`, the two adapters, the table, the `Row` schema, its Draft and Book, `layer`                                                            | 300                    |
| `kalfa/ledger/package.json`                   | `./sqlite` export; `better-sqlite3` optional peer; dev dependencies `better-sqlite3` 13.2.0 and `@types/better-sqlite3` (exact)                                                                | 8                      |
| `kalfa/ledger/src/SqliteLedger.test.ts`       | new: Q1, Q2, Q4 to Q11                                                                                                                                                                         | tests only             |
| `kalfa/ledger/src/Sqlite.test-support.ts`     | new: the subjects for both drivers, the fault, record and bad-row wrappers, generators (a) to (g)                                                                                              | tests only             |
| `kalfa/ledger/src/SqliteLedger.types.test.ts` | new: Q3                                                                                                                                                                                        | tests only             |
| `kalfa/ledger/src/Package.test.ts`            | P1 amended                                                                                                                                                                                     | tests only             |
| `kalfa/ledger/README.md`                      | the SQLite ledger section; "For a provider" now names `internal/provider.ts`; the package line gains the optional driver peer                                                                  | prose                  |
| `kalfa/ledger/GLOSSARY.md`                    | **Database**                                                                                                                                                                                   | prose                  |
| `pnpm-lock.yaml`                              | the two new dev dependencies                                                                                                                                                                   | generated              |

`LedgerTest.ts` and the other `*.test-support.ts` files do not change, so this pull request does not meet issue 2708's
lane there. `layer-rules.json` and `boundary-rules.json` do not change.

## Size

1. **One core.** `internal/provider.ts` and the memory ledger on it, `checks.decide` on a parsed body. No law changes;
   every memory suite passes as it does on main. About 6 agent hours.
2. **The SQLite ledger on node:sqlite.** `SqliteLedger.ts` with `Database`, `fromNodeSqlite`, the table and `layer`;
   the `./sqlite` export; Q1, Q3 (node half), Q4, Q5, Q6, Q7, Q10, Q11. About 6 agent hours.
3. **better-sqlite3.** `fromBetterSqlite3`, the peer and dev dependencies, P1 amended, Q2 and Q3's other half. About
   2 agent hours.
4. **Files, two ledgers, words.** Q8, Q9, the README section and the glossary word. About 2 agent hours.

Each slice lands whole and leaves `pnpm check` green.

## New names

For `kalfa/ledger/GLOSSARY.md`, under New names:

**Database**:
A synchronous SQLite as the SQLite ledger reaches it: one call that runs a statement and answers its rows at once, and
one that runs a body as one transaction. The app owns it and its file; the ledger never opens or closes one.
_Avoid_: Sql (today's name), connection, driver, store, port

`Draft`, `Book`, `Fault` and `Kept` are internal and no caller sees them, so they get no entry. "Draft" here is the log
as an atomic call has left it so far, which is what `MemoryLedger.ts` already calls it.

## Calls taken

- **Two adapters in one entry point, typed by the calls they make (85%).** Decision 0048 wants a vendor SDK as an
  optional peer needed only where it is used. A structural adapter loads nothing, so one `/sqlite` holds both, and Q3
  proves the real classes fit. Cost: a driver's API change shows in Q3, not in the caller's types.
- **The ledger never owns the database (90%).** As `NodeSqlite.ts` today: the app opens, closes and places the file.
  The ledger makes its table in the build.
- **`wait` hears its own build only (85%).** One process owns one database, as one OTP process owns its table. Today's
  ring rows let a Durable Object sleep under a parked wait; that is 2088's question, not this one's.
- **`STRICT` table (80%).** Rows of the wrong storage type become impossible. SQLite has had it since 3.37; Node 26's
  bundled SQLite and better-sqlite3 13's are newer. Cloudflare's is recalled to be newer too, and 2088 confirms it.
- **The meaning of "imports no kalfa package" (90%),** as settled above.

## Validation

`pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/ledger` after each slice,
then `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check` once at the end. Record each SQLite
suite's time alone and under turbo in the pull request, for issue 2708.

## Records

- `kalfa/ledger/GLOSSARY.md`: **Database**.
- No decision: every choice here follows 0048, 0063, 0076, 0078 and 0090, and each is easy to change while only tests
  use the SQLite ledger.
- No pattern doc: `effect-platform-wrapped-once.md` already says a platform is wrapped once; the README's provider
  section says how a provider uses `internal/provider.ts`.

## What this cannot tell us

- Whether the port fits Cloudflare's SQL as recalled: the docs could not be read from this session, and nothing here runs
  on workerd. 2088 finds out.
- How fast the SQLite suites are under turbo on a 4-core machine: not measured. Slice 2 measures it.
- Whether `@types/better-sqlite3`'s types match better-sqlite3 13's API exactly: Q3 checks only the calls the adapter
  makes, and Q2 checks them running.

## Open questions

None for the owner. One for the lead:

- Slice 1 (the shared core) as its own PR first? Lean: same PR, lands whole either way.

## Findings

- **A plain read inside a step reads the step's draft on SQLite.** A step that runs `ledger.read` through
  `Effect.runSync` reads, on the memory ledger, the state as kept; on SQLite, the same connection's open transaction,
  its own appends included. No law draws it: `REENTRIES` in `kalfa/ledger/src/Ledger.test-support.ts` holds only
  `"append"` and `"transaction"`. A ticket should decide whether every call of the ledger, a read too, dies inside a step.
- **Reads are not paged (D2).** Both providers take a whole stream at once. Today's referee paged by `PAGE`
  (`next/packages/libfabrika/src/ledger/internal/ledgerStore.ts`). A Durable Object's memory makes this matter for 2088.
- **Two builds over one database are not caught.** Each hears only its own appends in `wait`, and a step of one calling
  the other gets `StorageFailed` from a nested `BEGIN`. Nothing detects it.
- **No lint holds "no Node module" for the Ledger's product files.** The README promises it, and the package's own lint
  config cannot hold it while `lint:oxlint` runs with `--disable-nested-config` (root `package.json`) and decision 0098
  keeps rules out of the root `.oxlintrc.json`. It waits on issues 2544 and 2501.
- **The ticket's "It imports no kalfa package" predates the Diagnostics edge** (`kalfa/ledger/src/Errors.ts` imports
  `@kalfa/diagnostics/Hidden`). The plan reads it as "adds no kalfa package"; the ticket text could say so.
