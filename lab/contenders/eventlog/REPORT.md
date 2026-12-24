# Report: state is a fold over a log of typed events

## The answer first

- **The model works and is small.** One file of 374 lines (as the repo's formatter lays it out) keeps all of T1 to T6, T9, T11, T12 and both saved-state
  laws. 36 tests pass and `tsc` is clean.
- **`effect/eventlog` could not be used.** It is a sync engine for local-first apps, not a fold. Four tests show it
  ([`probe/upstream.test.ts`](./probe/upstream.test.ts)). The kernel is all ours. What Effect gives is what every
  contender gets: Schema, Context, fibers, Clock, `effect/sql`.
- **Evolution is both its best case and its worst.** State has no stored shape, so renaming a state, list to map and
  removing a state cost nothing. But every event name and shape ever written lives forever, old code skips new events
  in silence, and a change of meaning cannot be upcast.
- **Two things break:** T8 (two libraries with one event name merge in silence) and T7 e (old code on new data skips
  unknown events in silence, unless the author raised the program's version).

Everything below is a finding with a test, unless it says **guess** or **by reading the code**.

## The twelve questions

All tests are in [`test/`](./test). Run from `lab/`: `npx vitest run contenders/eventlog`.

|                | Verdict                                   | Test (file: name starts with)                                                | What it shows                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------- | ----------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1             | holds                                     | `steps.test.ts`: "T1 all or nothing"                                         | Two emits and a said event, then a failure: no commit, both folds unchanged. Inside the step its own writes are visible.                                                                                                                                                                                                                                                                                         |
| T2             | holds                                     | `steps.test.ts`: "T2 crash at every storage call"                            | A step has **one** storage call. Crash before it: absent. Crash after the bytes land: applied. The id counter and the note list always agree. The input is not kept by the receiver: the sender sends it again under the same id. The event is in the log once.                                                                                                                                                  |
| T3             | holds                                     | `steps.test.ts`: "T3 interruption" (two tests), `wiring.test.ts`: "T5"       | Interrupted between the writes or during the host call: nothing. Interrupted during the append: the interrupt waits, log and memory change together. Interrupted before (while it waits for its turn): nothing, and the turn is given back.                                                                                                                                                                      |
| T4             | holds                                     | `steps.test.ts`: "T4 concurrency", "T4 a library's own background fiber"     | 100 saves, 100 ids. Two processes, two logs. A library's fiber uses `transact` and waits its turn. One writer per process: there is no parallel work inside a process.                                                                                                                                                                                                                                           |
| T5             | holds, for a read                         | `wiring.test.ts`: "T5 restart during a host call"                            | Nothing was recorded, so the host is asked again. Safe because a scan is a read. For a host call that changes the world the model has no answer but "two steps and an id the host can dedupe on". That is a **guess**, not built.                                                                                                                                                                                |
| T6             | holds                                     | `steps.test.ts`: "T6 the same message twice"                                 | One commit, the same answer, also after a restart and for two sends at once. The set of seen ids is a fold of the log and grows forever.                                                                                                                                                                                                                                                                         |
| T7 a           | holds                                     | `evolution.test.ts`: "T7 a,b,c,f"                                            | `Schema.withDecodingDefaultKey` on the new field is the whole upcast.                                                                                                                                                                                                                                                                                                                                            |
| T7 b           | holds                                     | same                                                                         | A state's name is not stored: renaming it is free. An event's name is stored: `event("notes/kept", ..., { was: ["notes/saved"] })`.                                                                                                                                                                                                                                                                              |
| T7 c           | holds                                     | same                                                                         | List to map is a new fold over the same events. No data moves.                                                                                                                                                                                                                                                                                                                                                   |
| T7 d           | holds                                     | `evolution.test.ts`: "T7 d"                                                  | A removed state is a fold nobody runs. Its events stay in the log, unread.                                                                                                                                                                                                                                                                                                                                       |
| T7 e           | **breaks** by default, holds with a guard | `evolution.test.ts`: "T7 e: old code meets new data", "T7 e with the guard"  | Old code skips an event name it does not know, in silence: it lists two notes where there are three. A changed shape under an old name fails loudly with `FoldFailed`. With `program(name, steps, { version: 2 })` each commit is stamped and older code refuses the log with `TooNew`. The price: no way back to the old code after the new one has written, and the author must remember to raise the version. |
| T7 f           | holds                                     | `evolution.test.ts`: "T7 a,b,c,f"                                            | Version 2 opens version 1's log as it is. The old lines are byte for byte untouched.                                                                                                                                                                                                                                                                                                                             |
| T7, worst case | **breaks**                                | `evolution.test.ts`: "T7 worst case"                                         | Cents become dollars under one event name: the fold adds 250 and 3. Nothing in the log tells them apart. The author must make a new event name and keep a fold case for each, forever.                                                                                                                                                                                                                           |
| T8             | holds, and **breaks** in one case         | `steps.test.ts`: "T8 identity", "T8 two libraries that picked the same name" | A library twice, a state in a branch, a state per key in a loop, declarations in any order: all hold, because nothing is positional and a fold has no stored identity. Two libraries with the same **state** name: harmless. Two with the same **event** name: each folds the other's events. Loud only if the shapes differ. Only a naming habit (`library/instance/event`) prevents it.                        |
| T9             | holds                                     | `undo.test.ts` (two tests), `undo-inverse.test.ts`                           | See "Undo" below.                                                                                                                                                                                                                                                                                                                                                                                                |
| T10            | holds                                     | `types.test.ts`, checked by `tsc`                                            | See "Compile errors" below.                                                                                                                                                                                                                                                                                                                                                                                      |
| T11            | holds with `gather`                       | `wiring.test.ts`: "T11 a slow step"                                          | `step(input, { gather, decide })` asks the host outside the turn, so other inputs go through. `decide` then reads the state as it is now. A plain `step` that calls the host holds the turn for the whole call (**by reading the code**). Should it take other inputs? Yes for a read like scan. The author chooses per step.                                                                                    |
| T12            | holds                                     | `wiring.test.ts`: "T12 time"                                                 | The time of the last scan is a fold of the log. After a restart the timer sleeps until it is due, scans at once when overdue, and scans once, not once per missed tick.                                                                                                                                                                                                                                          |

The two laws of `.kalfa/guidelines/practice/saved-state.md`:

- **A stop at any step is the same run as no stop: kept.** `steps.test.ts`: "law 1". A new process for every message,
  started from the text on disk, writes the same log byte for byte. The commit holds a time stamp, so with a real clock
  the logs differ in `at` and in nothing else.
- **A replay never repeats outside work: kept.** `wiring.test.ts`: "law 2". Three restarts and three re-sends of the
  same input ask the host zero more times. The host's answer is the `watch/scanned` event.

## What effect/eventlog is, found by running it

[`probe/upstream.test.ts`](./probe/upstream.test.ts), on `SqlEventJournal` with a SQLite file.

1. **State is not a fold. It is whatever an Effect handler writes.** `EventLog.group(group, h => h.handle(tag,
({payload, entry, conflicts}) => effect))`. There is no pure function from events to state.
2. **The entry and the handler's SQL are one transaction.** A failing handler takes its own rows and the entry with it.
   This part is good and is what a server would want.
3. **A restart does not fold.** With `replay: false` in-memory state is empty. With `replay: true` every handler runs
   again: memory is rebuilt, and a durable table gets every row a second time. So a handler writes to memory only, or
   is idempotent.
4. **There is no step.** The caller writes events. Nothing holds a turn between "read the state" and "write the event":
   three concurrent "pick the next id and save" all write `n1`.
5. **The entry is built for sync.** `{ id: UUID v7 bytes, event, primaryKey, payload: MessagePack bytes }`. No commit
   grouping, no input id, no "append at this position", order by clock. It needs an `Identity` (a key pair) even with no
   remote. One local log makes five SQL tables, three of them for remotes.
6. **Could `EventJournal` at least be the store under our `Journal`? No (by reading the source).** It reads all entries
   or entries by id, never a range of one stream, and it has no expected position, so a stale second writer is not
   refused (`EventJournal.ts`, the service interface).
7. **The tie to `effect/reactivity`** is `EventLog.groupReactivity`: writing an event invalidates named keys so queries
   run again. That is for a UI. Not run here.

Kalfa's own Ledger fits far better (**by reading `kalfa/ledger/README.md`, not run**): named streams, an entry id made
by the writer, `expectedRevision`, read after a revision, wait for growth. The `Journal` here is a two-call subset of it.

## Undo

**Can a library that knows nothing of Notes undo Notes' events? Yes, two ways. Both were built.**

|                                | Retract ([`lib/undo.ts`](./lib/undo.ts), 69 lines)                        | Compensate ([`lib/undo-inverse.ts`](./lib/undo-inverse.ts), 68 lines)                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What undo appends              | `kalfa/retracted { seq }`: folds skip that commit                         | an inverse event for each event of the commit                                                                                                                         |
| What the kernel must know      | two events, about 15 lines                                                | nothing                                                                                                                                                               |
| What the program author writes | `...undo.steps`, and a list of events that are only answers               | an inverse event, a fold case for it and a table entry, **for every event**. `archived` must also carry the whole note (a before-image). Five extra things for Notes. |
| A stranger's library state     | covered without its knowledge (`undo.test.ts`: "a second library's fold") | covered only if that library ships inverses                                                                                                                           |
| The sequence                   | opts out with `{ whole: true }`, on purpose: an id is never reused        | left out by having no inverse                                                                                                                                         |
| Exactness                      | exact: the note comes back where it was                                   | lossy: an unarchived note comes back at the end of the list                                                                                                           |
| What listeners learn           | only `undo/undid { seq }`                                                 | real events (`unsaved`, `unarchived`) they can act on                                                                                                                 |

Both survive a restart, both are one atomic step, undo twice walks back two steps, a third says `undo/nothing`.

**What happens to the events the undone step said:** they stay in the log, every one. A connection that already
delivered them does not take them back, and one that pumps later still delivers them (`wiring.test.ts`: "a connection still delivers what an undone step
said"). Brief is
not told to forget. With the retract road a listener would have to hear `undo/undid` and work out what it meant.

Two costs found on the way:

- The log does not know which events change state. Only folds do. So Undo must be told which events are just answers
  (`except: [Found, Missing]`), or `undo` after a `find` would take back the `find`.
- The first Undo kept its whole stack. A fold written the natural immutable way (`[...done, seq]`) is quadratic: `undo`
  on 50,000 commits took **9.6 seconds**. With a depth limit of 100 it takes 35 ms.

## What the author writes twice

"Just set the state" is one line: `notes.set([...before, note])`. Here it is two: the event and its fold case. Does the
cost buy anything?

- Today's Notes (`lab/reference/first-pack/notes.fab.ts`) already writes twice: `notes.set(...)` and
  `Program.emit(declaration, "saved", note)`. Here the emit **is** the state change. For a program whose changes are
  all announced anyway, the count is the same and the two can no longer disagree.
- It buys: undo for free, time travel (`stateAt`), free change of state shape, one storage call per step, connections
  with no queue, an audit trail.
- It costs: an event for a change nobody would announce (the sequence's `took`, Watch's `told`), names that live
  forever, and a fold that must be pure and cheap.

## Owned lines and concepts

Counted without comments and blank lines, after the repo's Prettier (80 columns). Before formatting the kernel was 269
lines.

| File                                                          | Lines      |
| ------------------------------------------------------------- | ---------- |
| `kernel.ts`                                                   | 374        |
| `journals.ts` (SQLite layer about 20, the test disk about 30) | 59         |
| `lib/sequence.ts`                                             | 18         |
| `lib/undo.ts`                                                 | 69         |
| `programs/notes.ts`, `watch.ts`, `brief.ts`                   | 51, 58, 42 |

Owned concepts, 17 names and 4 errors:

- A program author learns 6: `event`, `fold` (with `.on`), `step`, `program`, `read`, `emit`.
- Whoever runs it learns 5: `Journal`, `spawn`, `send` (with an input id), `query`, `connect`.
- A library author may need 6 more: `foldCommits`, `whole`, `Retracted`, `Restored`, `transact`, `stateAt`.
- Four errors: `Stale`, `FoldFailed`, `BadInput`, `TooNew`.

Speed on this box ([`probe/size.test.ts`](./probe/size.test.ts), one run each, not a benchmark):

- Start a process: 0.2 ms in memory, 10 ms on a SQLite file. 1,000 inputs: 32 ms in memory, 471 ms on SQLite.
- Restart with 1,000 commits and run a step: 5 ms in memory, 9 ms on SQLite.
- Restart with 50,000 commits (4.1 MB): parse 24 to 39 ms, first fold 19 to 28 ms.

## Upstream modules it leans on

| Module                                                                                | Used for                            | Stability marker in 4.2.2 |
| ------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------- |
| `Schema` (`toCodecJson`, `encodeSync`, `decodeUnknownSync`, `withDecodingDefaultKey`) | events, inputs, upcasting           | stable on the ones used   |
| `Context.Service`                                                                     | `Journal`, `Reader`, `Tx`, the host | stable                    |
| `Effect` (`gen`, `try`, `uninterruptible`, `provideService`, `forkChild`, `sleep`)    | steps                               | core                      |
| `Semaphore`                                                                           | the one-writer turn                 | stable                    |
| `Clock`, `TestClock`                                                                  | commit time, Watch's timer          | stable                    |
| `Data.TaggedError`                                                                    | errors                              | stable                    |
| `effect/sql` `SqlClient`, `@effect/sql-sqlite-node`                                   | the durable journal only            | unstable                  |
| `effect/eventlog`                                                                     | **nothing** (probe only)            | unstable                  |

The kernel reaches into no private field of Effect.

## Compile errors a newcomer sees (T10)

From `tsc` on `test/types.test.ts` with the `@ts-expect-error` lines taken out:

- Host not provided: `Argument of type 'Effect<readonly Entry[], BadInput | FoldFailed | Stale, Host>' is not assignable
to parameter of type 'Effect<..., never>' ... Type 'Host' is not assignable to type 'never'.` Clear.
- Read-only code that emits: `Type 'Tx' is not assignable to type 'never'.` Clear once you know `Tx` means "inside a
  step". It is a compile error only: at run time it dies on the missing service.
- Wrong input type: `Type 'number' is not assignable to type 'string'.`
- Wrong step name: `Argument of type '"savee"' is not assignable to parameter of type '"archive" | "find" | "redo" |
"save" | "undo"'.` Good.
- A connection whose event does not fit the receiving input: `Type 'string' is not assignable to type 'never'.`
  **Poor**: it does not say which field is wrong.

What a person is told at run time: a failing step gives its own typed error and leaves nothing. Data newer than the
code gives `FoldFailed` with the schema error when a shape changed, and **nothing at all** when an event name is new.
A message that cannot be delivered gives the sender's `pump` the receiver's error and the reader stays where it was.

## What an Effect author would find odd

- A process is a value returned by `spawn`, not a service or a Layer. Steps are called by name with `send("save", ...)`.
- Folds are plain synchronous functions that throw on a bad payload. The kernel wraps them in `Effect.try`. An event
  schema may need no services.
- `Tx` and `Reader` are services the kernel provides per step, much like `Effect.Transaction`. `emit` outside a step is
  a type error, not a design-time impossibility.
- `connect` returns a `pump` effect with a cursor in a closure, not a `Stream`. A `Stream` over `Journal.read` would be
  more idiomatic. Not built.
- The kernel parses its own log lines with `JSON.parse` and no schema. Payloads are checked, the commit envelope is not.
- `event(...)` returns a function with extra fields. `Schema.TaggedClass` would be the usual way to name a fact.

## The strongest argument against, as its critic would write it

"You did not remove the migration problem, you made it permanent. A stored state has one current shape and is migrated
once. Your log holds every shape every version ever wrote, and every reader must understand all of them on every start,
forever. Your own test shows the two failures that matter: old code ignores a new event without a word, and a change of
meaning cannot be seen at all. The free rename of state is real, but it is the cheap half.

The log grows without end and so does the start time and the set of seen input ids. The cure is a snapshot, and a
snapshot is a stored state shape: the moment you need one, the evolution benefit is gone exactly where the data is
largest. You have not built snapshots, so you have not paid for your own design yet.

Undo by retraction changes what the past means. Every later commit was decided against a state that, after the undo,
never was. Other processes already heard the events. You had to teach the kernel two events for the sake of one
library, and you still had to hand Undo a list of events to ignore, because your log cannot tell a change from an
answer.

Folds must be pure and cheap, and the natural way to write one in TypeScript is neither: your own Undo took 9.6
seconds. Authors, and agents most of all, will write `[...list, item]`.

And the thesis was to hand the model to Effect. The one upstream module made for this did not fit, so all of it is
yours. It is small because it is one writer, one process, all in memory. It will not stay small."

My reply: the last point is fair and is the main finding. The first is the real trade and the owner should choose it
knowingly. The snapshot point is the one I cannot answer with evidence.

## What surprised me

- State has no identity in this model. Only events do. The identity questions of T8 mostly dissolve, and the
  collision risk moves to event names.
- A connection needs no queue and no durable cursor. The sender's log is the queue, and the log position is the
  message id. A receiver that was down reads later (`wiring.test.ts`: "connections").
- Upstream `replay` doubles a durable table.
- Today's Notes already emits an event beside each `set`.

## What this cannot tell us

- **Snapshots and compaction.** Not built. One number says when they would be needed
  ([`probe/big.run.ts`](./probe/big.run.ts), one run): 500,000 commits are 48 MB, a restart parses them in 340 ms and
  folds in 82 ms, and the heap is 219 MB. So memory, not time, is the first limit, and it comes around a million
  commits for one process. I have no evidence on how a snapshot would live with evolution and with retraction. My
  **guess**: a snapshot kept as a cache beside the log (fold name, a version the author raises, a position) keeps the
  free change of shape at the price of one full fold after each change, and the log itself can then never be cut.
- **A host call that changes the world.** Only reads were tried.
- **More than one machine.** One writer per process is enforced by the journal's primary key (`sqlite.test.ts`:
  "two live copies"), on one SQLite file. Nothing was run on Cloudflare or on the real Ledger.
- **The 670 laws of today's `@kalfa/program`.** `lab/upstream/kalfa-today/` had a list and no report when I looked. I
  did not map them. Supervision, monitors, tools, MCP and publications have no counterpart here.
- **Whether authors write good events.** The reading test of the rubric is not mine to run.
- The speed numbers are one run on one box. The first big run also found a bug of mine that 36 small tests had
  passed: a spread of 500,000 values into `Math.max` overflowed the stack.
- The upstream clone worked, so tests and docs were read from it. Its own test suites were not run.
