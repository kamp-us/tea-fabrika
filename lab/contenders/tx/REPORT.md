# Report: a step is an `Effect.tx`

**Verdict.** The thesis holds further than I expected. State, all-or-nothing steps, identity by name, undo across
libraries and schema evolution all come from `TxRef`, `Effect.tx` and `Schema`, with a kernel of 367 lines. It holds
only after one inversion: the store write goes **inside** the transaction body as its last action and is the commit
point. Three things do not hold, and they are the price: a host call inside a step can run twice, a write outside a
step is silently not durable, and with one writer per process the optimistic part of `Effect.tx` does no work.

Everything below is a **finding** with a test unless it says **guess**. Run: `cd lab && npx vitest run contenders/tx`
(43 tests) and `npx tsc --noEmit -p contenders/tx`. The upstream clone worked, at the commit `lab/README.md` names.

## The hard points, faced

The commit of `Effect.tx` is synchronous and in memory, and there is no commit hook
(`lab/node_modules/effect/src/Effect.ts` lines 27532 to 27594: `commitTransaction` is called from the loop's `step`,
with no callback). So I did not try to persist after the commit. I persist before it.

| Window | What happens | Test in `test/crash.test.ts` |
| --- | --- | --- |
| Killed before the record lands | Step absent. The sender has no answer and sends again. | T2, crash points 1 to 5 |
| Killed after the record lands, before memory commits | Step whole after restart. The resent message is dropped by its id. | T2, crash point 6 |
| The store answers the write with an error, bytes landed or not | The record is taken out with `remove`. Step absent, process goes on. | "the store answers the write with an error" (two cases) |
| The write lands, answers with an error, and `remove` fails | The process refuses all later steps. A restart finds the step whole. | "taking it out fails too" |
| The body reruns after it stored a record (conflict on a volatile `TxRef`) | The second attempt overwrites the record under the same number. | "the body can run again after it stored its record" |
| The same, and the process dies before the second record lands | A restart finds the first attempt's record. It read a volatile value that no longer held, and after a crash nothing volatile is left, so it is a step that could have happened. | "the process dies before the second record lands" |
| The same, and the second attempt fails | The first record is taken out. | "the second attempt fails" |
| Interrupted while the record is being stored | The write is uninterruptible. The step ends whole in memory and on disk, and the fiber's exit was `Success`. | T3, "interrupted after the writes" |

One branch in `kernel/Process.ts` is **not reached by any test**: the roll-forward for "record landed, transaction did
not commit". In 4.2.2 no interruption point sits between the end of the uninterruptible write and the commit, so I could
not get there. I kept it because nothing in Effect's contract promises that.

**The smallest honest fixes** for what still breaks:

1. *A host call inside the body runs again on a rerun* (test: `hostCalls: 2`). Fix that costs nothing in the kernel: ask
   the host between steps, as Watch's own scan does (`programs/Watch.ts`, `background`). **Guess:** a one-line type
   change, `transact` accepting only steps whose requirement is `Process.Current`, would make the compiler enforce it.
   I did not apply it because the SPEC's `scan` reads most simply with the call inside.
2. *A plain `Effect.tx` write to a cell outside a step is memory only* (test: `BREAKS: a durable cell written by a plain
   Effect.tx`). Fixes, each with a cost: stop handing out the `TxRef` (`Cell.ref`), which gives up "it is a real
   `TxRef`"; or compare each cell's `version` at the next step and store strays late, which leaves a loss window.
   **Guess:** the right fix is upstream, a prepare hook on `Effect.tx` that runs after validation and before commit. It
   would also remove the lock and about 60 of the 171 lines in `Process.ts`.
3. *Storage `set` must be atomic for one key.* My disk and SQLite are. Upstream `layerFileSystem` writes with
   `writeFileString` (`KeyValueStore.ts` around line 510), which is not. I did not test a torn record.

## T1 to T12

| | Verdict | Test |
| --- | --- | --- |
| T1 | **holds** | `crash.test.ts` "T1 all or nothing": nothing in memory, no storage call at all |
| T2 | **holds** | `crash.test.ts` "T2 crash at every storage call": 6 crash points, each whole or absent, input not lost because the sender resends under the same id, event said once. `real.test.ts`: about 15 SIGKILLs over 150 messages on SQLite, every note, id and event once |
| T3 | **holds** | `crash.test.ts` "T3 interruption" (before, between, during the store write), `concurrency.test.ts` "T3 interruption during the call to the host" |
| T4 | **holds**, with one **break** | `concurrency.test.ts`: 100 saves, two processes, a library fiber that writes through `transact`. Break: a write by plain `Effect.tx` outside a step is not stored |
| T5 | **holds** | `wiring.test.ts` "T5": the host is asked again. Safe here because the scan only reads and telling is deduplicated by a cell per path. Not safe for a host call that acts |
| T6 | **holds** | `crash.test.ts` "T6 the same message twice" |
| T7 | (a) (b) (c) (d) (f) **hold**, (e) **breaks** in one case | `evolution.test.ts`. (a) is upstream `Schema.withDecodingDefault`. (b) (c) are `from: [Cell.source(old, migrate)]`. (d) the bytes stay forever. (e) a changed shape is a loud defect and nothing is written, but a new **field** is read by old code without complaint and dropped at its next write |
| T8 | **holds**, with one **break** | `identity.test.ts`: used twice, reordered, branch, per key in a loop. Same name with different schemas is a defect at first use. Break: same name with the same schema object silently shares one state |
| T9 | **holds** | `undo.test.ts`: two states of two libraries, redo, undo after a restart, undo twice, undo killed at its storage call. Events of the undone step stay said, and undo says `undone`. Notes leaves the sequence out (`except: [ids.cell]`), because the `saved` event already showed the id. The Book test leaves nothing out, to show both |
| T10 | **holds**, with limits | `test/types.ts`, errors quoted below |
| T11 | **holds as designed** | `concurrency.test.ts` "T11": a step that waits for the host blocks its own process and no other. "T11 the other way": with the host call between steps the process stays open. Should it block? Yes: one writer is what makes the store write a safe commit point |
| T12 | **holds** | `wiring.test.ts` "T12 time": the next scan time is a cell. No early scan after a restart, one catch-up scan after a long stop |

The two laws: **law 1 holds**, and stronger than asked, the stored bytes are equal too (`wiring.test.ts` "law 1").
**Law 2 holds** in this sense: a restart loads cells and runs no step again, so a stored answer is never asked for again
("law 2"). An answer that was not stored yet is asked for again (T5).

Compile errors a newcomer sees (from `test/types.ts` with the `@ts-expect-error` lines taken out):

```
Cell.get outside a step:    Type 'Current' is not assignable to type 'never'.
Watch without its host:     Type 'Folder' is not assignable to type 'never'.
Cell.set on a read-only:    Type 'ReadOnly<number>' is missing the following properties from type 'Cell<number>': schema, initial, from, writable
Wrong value:                Argument of type 'string' is not assignable to parameter of type 'number'.
Wrong input name:           Argument of type '"sav"' is not assignable to parameter of type 'InputName<Program<{ readonly save: Input<...>; ... }>>'.
```

Limits of T10: read-only is a view of one cell (`Cell.readonly`), there is no read-only step. A stored value the schema
cannot read is a defect at the cell's first use, not a typed error and not found at `open`, because cells are lazy.

## Owned lines and concepts

Lines without blank lines and comments: `Cell.ts` 122, `Process.ts` 171, `Program.ts` 32, `Connection.ts` 21,
`internal.ts` 17, `index.ts` 4. **Kernel: 367.** Libraries: Sequence 6, Undo 47. Programs: Notes 41, Watch 39, Brief 24.

Public names an author must learn that Effect does not teach, **22**: `Cell.make`, `Cell.at`, `Cell.source`,
`Cell.readonly`, `Cell.ref`, `Cell.get`, `Cell.set`, `Cell.update`, `Cell.modify` (the last four are `TxRef`'s with a
lookup), `Cell.changes`, `Cell.restore` (these two only for libraries such as undo), `Process.open`, `transact`, `send`,
`receive`, `Process.say`, `process.events`, `process.eventsFrom`, `Process.Current`, `Program.make`, `Program.input`, `Connection.run`. Concepts: **6** (cell, step, event,
program with inputs, message id, connection).

Rules an author must know that no type shows, **3**: write durable cells only inside a step; do not call the outside
world inside a step unless a second call is harmless; pick cell names that cannot collide (libraries take a name from
their caller).

## Upstream modules it leans on

| Module | Use | Stability mark in 4.2.2 |
| --- | --- | --- |
| `Effect.tx`, `Effect.Transaction`, `Effect.txRetry` | the step, the journal, waiting for events | stable |
| `TxRef` | every cell. The kernel also reads its public field `value` (the committed value) | stable |
| `Schema` (`toCodecJson`, `fromJsonString`, `withDecodingDefault`) | encoding, evolution | stable |
| `Semaphore` | one writer per process | stable |
| `effect/persistence/KeyValueStore` | storage: memory, files, SQL | **unstable** |
| `@effect/sql-sqlite-node` | the real-kill test only | not checked |
| `TestClock`, `Latch`, `@effect/vitest` | tests only | stable |

The journal's shape (`Map<TxRef, { version, value, written }>`) is part of the stable `TransactionMeta` type. The whole
model stands on it.

## What an Effect author would find surprising

- I/O inside `Effect.tx`. The type allows any Effect, but transactional code is expected to be free of outside effects,
  because the body reruns.
- `transact` dies when called inside a transaction, where `Effect.tx` would compose. Composing would let memory commit
  across two processes while durability could not (`concurrency.test.ts`, "a step of one process cannot take a step of
  another").
- A lock around an optimistic transaction. Between steps there are never conflicts, so retry on conflict only fires
  for volatile `TxRef`s.
- `Process.say(Saved, { note })` repeats the schema at the call. It buys a typed event with no registry.
- Cells resolve lazily through a registry that is mutated as a side effect, with `TxRef.makeUnsafe`.
- Schema failures on stored data are defects.

## The strongest argument against, as its critic would write it

"You did not build on software transactional memory. You built a single-writer actor with a write buffer and called the
buffer `Effect.tx`. The lock means two steps never conflict, so the optimistic machinery contributes two things, a
journal and a rollback, which a draft map gives you in twenty lines with no rerun. In exchange you took on STM's
oldest rule, no side effects in a transaction, in a product whose steps exist to talk to hosts, agents and people, and
the compiler does not hold that rule for you. Your durability depends on a second rule the compiler cannot see, that
every write goes through `transact`, while your own API hands out the raw `TxRef`. Your atomic unit ends at one process,
which is exactly where Kalfa's interesting problems start: connections are at-least-once with a cursor, like any
queue. And every step stores each touched cell whole, the log is never compacted, every event ever said sits in
memory, and undo stores full before and after values. The 367 lines are honest, but they are a storage engine in
embryo, and Kalfa would own all of what it grows into."

My answer to it, as **guess**: the first half is right and is the finding. What `Effect.tx` really buys is not
concurrency, it is that a stranger's library takes part in the caller's atomic step with no API of ours in between, and
that undo can see every write without anyone's cooperation. A draft map would need its own protocol for both.

## What this cannot tell us

- Nothing about size or speed. Whole-value writes, a log that only grows, all events in memory, a load that reads
  every record: none of it was measured, and there is no compaction.
- Nothing about two OS processes that open the same process id on one store. There is no fencing. **Guess:** they
  overwrite each other's records.
- Nothing about a torn record from a store whose `set` is not atomic.
- Nothing about long work inside one program (ask an agent, wait a day, go on). A step is short. The model says "make
  it cells and two steps", and I did not build an example.
- Nothing about views for a page. `TxRef` has no change stream of its own. `TxSubscriptionRef` exists upstream and was
  not tried.
- Whether `TxHashMap` or `TxQueue` can be durable cells. They hold a `TxRef` inside (`TxHashMap.ts` line 89), but I
  found no public way to build one around an existing ref, and did not probe further.
- The dedupe set of message ids only grows. Connections avoid it with a cursor, plain `send` does not.
