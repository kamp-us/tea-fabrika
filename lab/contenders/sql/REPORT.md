# Report: contender "sql"

**Verdict.** The thesis holds further than expected, and it narrows the hypothesis. With SQLite under it, Kalfa needs
no journal, no replay and no transaction machinery of its own: T1 to T6, T11 and T12 hold with tests, and a real
`SIGKILL` at every storage call finds no partial step. But the thing Kalfa leans on here is the **database**, not
Effect. Effect gives the plumbing (services, typed errors, scopes, `withTransaction`). The semantics come from SQLite.
On a store that cannot commit several rows at once, such as today's Ledger, the whole model is gone, and Kalfa is back
to owning a journal.

How I know each thing is named beside it: a test in `test/`, or a source file and line. Guesses are marked **guess**.
Upstream clone: commit `dae59779ac627a6c5ba76f1f6e9a5977d52aa2ac`.

## The twelve questions

| | Verdict | Test (file in `test/`) | What it shows |
| --- | --- | --- | --- |
| T1 | **holds** | `T1: a step that writes two states...` (step) | Nothing of the failed step is visible. The inbox row says `failed` with the error text. The same id again fails the same way and runs nothing. |
| T2 | **holds** | `T2: SIGKILL at every storage call...` (crash) | A child process is killed before and after each of 12 storage calls (24 kills). The bytes on disk show the step whole or absent. The input is `absent` only when the kill came before `send` stored it, and then the sender never got an answer and sends again. After restart and resend: one note, one `saved`, the next id. |
| T3 | **holds** | three `T3: interrupted ...` tests and `T3 probe` (step), T5 (host) | Interrupted before, between and after the writes: nothing visible, the input stays `pending`, the next drain runs it whole. `withTransaction` rolls back on interruption and the client works at once. During a host call there is no transaction to roll back: the request row stays and the host is asked again. |
| T4 | **holds** | `T4: 100 saves at once...`, `T4: a library's own fiber...` (step) | 100 ids, no gap. Two processes are two files. A library's fiber can change state only by sending an input, so it waits for the running step: read, wait, write loses no update. |
| T5 | **holds, with a condition** | `T5: Watch dies while the host scans...` (host) | The host is asked again after the restart. The answer is recorded once. A third start does not ask a third time. This is safe only for a host call that may be repeated. A call that must happen at most once needs the host to dedupe on the request id; the model gives the id but cannot make the host use it. |
| T6 | **holds** | `T6: the same message twice...` (step) | `kalfa_inbox.id` is unique. The second copy runs nothing and gets the recorded events. Three racing copies: one step. |
| T7 | **holds for a to e, f in part, one break** | `T7 a-d, f`, `T7e probe`, `T7 breaks` (evolution) | Real migrations in the transaction that opens the file. A failed migration leaves the file untouched, schema changes included. Old code on a newer file is refused by the kernel. (f): there is no copy to a new process, but the migration is hand-written SQL, so "no hand-made step" does **not** hold. **Break:** Undo's saved images have the old columns. Redo across a column rename fails (whole, typed). |
| T8 | **holds, one break** | four `T8` tests (identity) | Identity is a table name, a cell name or a row key. One library twice, reordered declarations, a cell used in a branch, a cell per key in a loop: all hold. Same table name or same library name: the open fails loudly. **Break:** two libraries that pick the same cell name with the same schema share the cell in silence. |
| T9 | **holds, one break** | three `T9` tests (undo) | Undo, redo, undo after restart, undo twice, redo cleared by a new step. The sequence is left out on purpose: the program does not list its table, so an id is never reused (the test shows id 3 after undoing id 2). Events of the undone step stay said; Undo says `undone { step }`. **Break:** tracking the shared cell table also undoes another library's bookkeeping. Undoing a timer tick resets its due time and the timer never fires again. |
| T10 | **holds, one hole** | `types.test.ts`, checked by `tsc` | Five compile errors below. Typed errors: `StepFailed`, `SqlError`, `SchemaError`, `OpenFailed`. **Hole:** raw SQL is a string, so the types cannot stop a write in read-only code. The read-only connection stops it at run time. A handler's own error type is lost: it comes back as `StepFailed` with text. |
| T11 | **holds** | `T11: an input that takes a minute...`, `T11 probe` (host) | The slow call runs outside any transaction, so other inputs are handled meanwhile. Should it? Yes: the probe shows an open transaction makes a second connection fail with `LockTimeoutError`. The cost: the answer's step sees state that later inputs have changed. |
| T12 | **holds** | `T12: Watch by itself...` (host) | The due time is a cell. A restart keeps it (no early tick, no late one). Down across many due times gives one tick, not one each. Each change is told once across the restart. |

The two house laws. **A stop at any step is the same run as no stop: holds** (`Law 1` in laws.test.ts: a new process
for every message gives the same dump of every table as one process). The state goes through the SQLite file, not
through text. **A replay never repeats outside work: holds, because there is no replay.** A committed step never runs
again. A host answer is one handled input (T5).

## The compile errors a newcomer sees

From `test/types.test.ts` with the `@ts-expect-error` lines taken out. The useful line of each:

1. A step that calls the host: `Type 'Folder' is not assignable to type 'InStep'.` It sits at the end of a 12-line
   error about `Generator` and `IteratorResult`. A newcomer will not find it quickly.
2. Watch opened with no host: `Type 'Folder' is not assignable to type 'never'.` Plain Effect.
3. A write in read-only code: `Type 'SqlClient | Step' is not assignable to type 'SqlClient'.` Readable.
4. A wrong input name: `Type '"sav"' is not assignable to type '"archive" | "find" | "redo" | "save" | "undo"'. Did you mean '"save"'?`
   A wrong payload: `Type 'number' is not assignable to type 'string'.`
5. A connection that does not fit: `Type 'string' is not assignable to type 'never'.` Correct but says nothing of why.

## Facts

- **Owned lines:** `kernel.ts` 377 without comments and blank lines. About 150 of them are types and interfaces.
  Libraries: Sequence 21, Undo 94, Every 36. Programs: Notes 42, Watch 45, Brief 39.
- **Owned concepts** (public names Effect does not teach), 13: `Program` (`make`, `input`, `event`), `Process`
  (`open`, `send`, `query`, `settled`), `Step`, `say`, `Cell`, `Ask`, `Library` (`migrations`, `opened`, `background`),
  `Connection` (`make`, `deliver`), `StepFailed`, `OpenFailed`, the message id, the five `kalfa_` tables, and the rule
  "a step body may need the database and the step, never the host". The five tables are public: Undo reads
  `kalfa_inbox` and tracks `kalfa_cell`. A program author must also know SQL, which Effect does not teach either.
- **Speed on this box:** open a process 7 ms, 1,000 `save` inputs 1.3 s (one transaction each, WAL, default sync).
- **Suite:** 33 tests, 10 files, about 12 seconds, 9 of them the 25 child processes of the crash test.

## What it leans on upstream

| Module | Marker | Used for | Depth |
| --- | --- | --- | --- |
| `effect/sql` `SqlClient` | `@stability unstable` (SqlClient.ts:9) | `withTransaction`, tagged template, `unsafe`, `insert` | Public only. |
| `effect/sql` `Migrator` | unstable | `make`, `fromRecord`, the `table` option, one table per library | Public only. Has a gap, below. |
| `effect/sql` `SqlSchema` | unstable | `findAll` in the programs | Public only. |
| `@effect/sql-sqlite-node` | unstable; `node:sqlite` itself prints "experimental" | The file, WAL, `BEGIN IMMEDIATE`, read-only mode | Public only. |
| `effect/reactivity` `Reactivity` | unstable | Only because `SqliteClient.make` requires it | One layer. |
| `Schema`, `Context`, `Effect`, `FiberSet`, `Semaphore`, `Cause`, `Exit` | stable core | Codecs, the `Step` service, the loops | Public only. |

No private field of Effect is touched. Every upstream module the model stands on is marked unstable.

Findings about upstream:

- `withTransaction` is `uninterruptibleMask` around begin, with the body restored, and rolls back on any failure or
  interruption (SqlClient.ts:809 on; probed by `T3 probe`).
- The node client is one connection behind `Semaphore.make(1)` (SqliteClient.ts, `makeSqliteAcquirers`). So two
  transactions on one client queue. A second client gets `SQLITE_BUSY` after `busyTimeout`, and that wait blocks the
  Node event loop (the module's own header says so).
- **Gap:** `Migrator` skips every migration whose id is not above the latest one in the table and never checks that
  the table is ahead of the code (Migrator.ts, `currentId <= latest.value.id`). Old code opens a newer file in silence.
  `T7e probe` shows it. The kernel adds the check.
- The Durable Object client (`packages/sql/sqlite-do/src/SqliteClient.ts` in the clone) has `withTransaction` over
  `storage.transaction()`, and its header warns against waiting on timers inside a transaction. Read, not run: the lab
  is Node only. **Guess:** this kernel would run there with the driver swapped, minus the read-only second connection.

## What an Effect author would find surprising or unidiomatic

- **State is not in the type.** `yield* sql\`INSERT INTO note ...\`` names a table by a string. Rename the table and
  nothing fails to compile. Effect authors expect the requirement channel to carry what code touches. Here it carries
  only "some database".
- **A step body is a bare generator**, not `Effect.fn`. `Program.input(schema, function* ...)` was chosen so the
  kernel can pin the requirement type. It reads like `Effect.gen`, and it is one more near-copy of it.
- **A handler's typed error is thrown away.** It must be stored in the inbox as text, so `send` fails with
  `StepFailed { error: string }`. Idiomatic Effect would keep `E`.
- **`Ask` splits one thought in two.** Where Effect code would write `const changes = yield* host.changes(folder)`,
  this model writes the request in one step and handles `watch/changes/answered` in another, with the `why` carried by
  hand in the request. It is a state machine written by hand. `effect/workflow` exists to hide exactly that.
- **`process.sql` is exposed** for the host side, and `Library.background` gets a loosely typed `sendEncoded`.
- **Two layers of migration naming:** the Migrator wants `0001_name` keys. A typo in the number is a silent skip.

## The strongest argument against, as its critic would write it

"This is not an Effect programming model. It is a small transactional-outbox framework with Effect syntax. Everything
that makes it correct is SQLite: take SQLite away and nothing is left. Kalfa's product runs on a memory journal and on
the Ledger, which is an append-only log that takes one entry per append (`kalfa/ledger/README.md`). To commit a step
there, state changes and events must be packed into one entry, and that is a journal, the very thing this contender
says Kalfa should not own. So the model does not shrink Kalfa. It moves Kalfa onto one storage engine and calls the
difference zero.

It also gives up the type system at the most important place. State identity is a string inside a SQL string. Two
libraries can share a cell by accident and nothing notices. Undo is 94 lines only because it does not know what any row
means: the timer counterexample shows it breaking another library by doing its job. Fixing that needs libraries to
declare which state is undoable, and then the kernel owns a state registry after all.

And the program author must write SQL, migrations and a hand-made state machine for every host call. Notes is 42 lines
here because Notes is a table. A program whose state is a tree, or whose step is a conversation with an agent over
four host calls, will read far worse than today's `State.make` and a straight-line generator."

I think the first paragraph is right and is the main result. The second is right about cells and half right about
Undo (listing tables is a declaration; it is too coarse for the cell table). The third is a **guess** on both sides:
this lab's three programs are all table-shaped.

## What is lost if the store is not SQL

- **The transaction.** Needs any store with an atomic write of several keys. SQLite in memory keeps the steps
  (`an in-memory store` in edges.test.ts) but loses the read-only connection: a second connection to `:memory:` is
  another, empty database. The Ledger's one-entry append does not keep the transaction at all.
- **Undo as a stranger's library.** It is all triggers. Without them the kernel must offer a write hook or an image of
  each step's writes, which is a journal again.
- **Evolution.** `Migrator`, `ALTER TABLE`, and a schema change that rolls back are the database's.
- **The read-only connection**, which is the only thing that really stops a write in read-only code.
- **Per-key state as rows**, and `find` as a query instead of a scan of a list.

## Choices I made, and why

- **One file per process**, not a `process` column. It is what a Durable Object gives, and isolation costs no code.
- **A failed step is recorded as `failed`** and is not retried. Otherwise one bad input blocks the inbox forever. A
  transient `SqlError` in a step is recorded the same way, which is too harsh: a real kernel would retry those.
- **The sequence is left out of Undo.** "Never reused" beats "everything goes back".
- **Events of an undone step stay said.** An outbox row may already be delivered. Undo says `undone` and takes none back.
- **Inputs run one at a time, in arrival order.** No parallel steps in one process.
- **Delivery mark on the sender's side**, message id `connection/sequence`, so a pass that dies half way resends and
  the receiver drops the copy (`Connections` test). When the receiver is down the events wait in the sender's outbox.

## What this cannot tell us

- Power loss. `SIGKILL` keeps what the OS has buffered. A pulled plug needs `synchronous = FULL` and a different test.
- Cloudflare Durable Objects. Read in the source, never run.
- Most of what today's `@kalfa/program` pins: links, monitors, supervisors, pids, tools, outputs and views, the MCP
  server. None of them is built here, so "kept or lost" is unknown for them. Timers, the inbox, send-once and restart
  are covered.
- What a failed ask should do. Today a host call that fails stays `pending` and is asked again on every drain and
  every restart, with no limit, no backoff and no event (`a host call that fails stays asked` in edges.test.ts). That
  is a hole, not a design.
- Outbox growth. Nothing ever deletes a delivered event or a handled input.
- Programs that are not table-shaped, and steps that need several host calls in a row.
- How it reads to a person. No reader has seen these programs.
- The second verdict. Nobody but the builder has tried to break these tests.
