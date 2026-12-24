# Second opinion: the "sql" prototype

**Verdict.** The core claim is true: a step that is one SQLite transaction is whole or absent. I killed a whole world of
three processes with a real `SIGKILL` before and after each of its 435 storage calls (870 kills). Restarted, every run
ended as if it had never been killed. The shared suite agrees.

What is weak is everything the transaction does not cover: who sent a message, which copy may run it, when a host's
answer arrives, what an old file means to new code, and what Undo may touch. There I broke most of the rows that the
builder marked "holds". Some breaks are a few words to fix. The rest belong to the model.

**The builder's headline catch is wrong.** The report says that on "a store that cannot commit several rows at once,
such as today's Ledger, the whole model is gone". Kalfa's Ledger has `Ledger.transaction`, which keeps every append of a
step or none (`kalfa/ledger/src/Ledger.ts`). I ran the same step model on the published `@kalfa/ledger` 0.2.0, and the
step survives. What is lost there is SQL as a state model. So the lesson is not "Kalfa leans on the database". It is
"a step needs one atomic commit, and Kalfa already owns a store that has it".

## Run it

From `lab/`, after `npm install`:

```sh
npx vitest run redteam/sql --exclude '**/ledger/**'                       # everything but the Ledger probe
(cd redteam/sql/ledger && npm install) && npx vitest run redteam/sql/ledger
STRIDE=1 npx vitest run redteam/sql/world-kill                            # all 870 kills, about 6 minutes on 4 cores
node --expose-gc --no-warnings redteam/sql/measure.ts processes           # then again with `history`
```

`SHOW=1` prints the counts. A test named **BREAKS** is green while the counterexample still happens, so a red one means
that somebody fixed it. The builder's folder is unchanged; its 33 tests and `tsc` pass here.

## The shared suite

`adapter.ts` drives the builder's own programs. It counts each `exec`, `prepare`, `all`, `run` and `get` of
`node:sqlite` as one storage call, so BEGIN and COMMIT are calls of their own.

| Property | Result | How much |
| --- | --- | --- |
| C1 to C6 | pass, with Brief aligned (below) | 12 seeds of 40 operations; C4 on 3 seeds |
| C4, deeper | pass | kills at call 1 to 40, 2 seeds. Up to call 29 each kill hit all 80 operations; at call 40 it hit 23 |
| C1 with the builder's own Brief | **fails** on 16 of 25 seeds (first: 1 to 6) | only Brief's events differ |

Brief fails for two reasons:

- **A defect.** Brief takes any `found` as the full list, also the answer to a search (seeds 1, 3, 5, 6). After
  `find "zebra"` it has forgotten every note (`connections.test.ts`). Its own comment says that `found` carries the full
  list. A search's `found` does not.
- **A defensible choice.** Brief says `repeated` when it *ever* told that change with those notes (seeds 2, 4). The suite
  compares with the last thing told about the path. The SPEC's words allow both.

`programs-aligned.ts` changes these two rules and nothing else. Choices the adapter makes: a poll is the timer's own
input, and `settle` calls `Connection.deliver` by hand, because **nothing in the prototype runs a connection**.

## The twelve questions

Test files are in this folder. "Shallow" means that I applied a fix of a few words to a copy, that the counterexample
stopped, and that the copy still passes the builder's 33 tests (`fixes.test.ts`).

| | My verdict | Why |
| --- | --- | --- |
| T1 | **Weaker than claimed** | Holds for a failing handler. Broken by a handler that runs `COMMIT`: half a step stays, and the step is reported as failed. `COMMIT` then `BEGIN` lets a *failed* step say an event (`step.test.ts`). |
| T2 | **Confirmed** | 870 kills over first open, migrations, saves, undo, host answer, tick and both deliveries: 0 wrong (`world-kill.ts`). The builder killed one `save` at 12 calls. |
| T3 | **Broken, shallow** | Interrupts from outside: the builder's tests are sound. A handler that ends in an interrupt *of its own* (joining an interrupted fiber) leaves its input pending for ever. Every later input fails, and the file cannot be opened again. |
| T4 | **Broken with two copies, shallow** | One copy: 100 saves, 100 ids. Two operating system processes on one file saved 6 to 17 of 400 notes twice, in every run. The row is read outside the transaction and marked with no check that it is still pending. |
| T5 | **Confirmed**, with the builder's condition | The host was asked again in 24 of the 870 kills. Added: an answer whose step fails is marked `failed` for good. The work is paid for, and a fixed program never sees it. |
| T6 | **Weaker than claimed** | The same message twice is one step. But one id with two *different* messages drops the second and answers with the first one's events. A sender that picks the id `ask/1` makes the kernel throw a host's answer away. A repeat also uses up a step number, which Undo's event then shows (step 3, not 2). |
| T7 | **Broken** | (e) is refused only when a migration number moved. A **cell** has no version: old code opens newer data and drops the unknown field at its next write. (b) A renamed cell starts empty, with no error. An input accepted by the old version can become `failed` under the new one. A pending host request that no longer decodes is never asked, and `settled` says all is done (`evolution.test.ts`). |
| T8 | **Broken in more ways than reported** | Beside the shared cell name: libraries `a/b` and `a-b` share one migration table, so the second one's tables are never made. Two uses of a library with one fixed name, as Sequence has, start only the first one's fiber. Two libraries with one input name: the last spread wins. All in silence. |
| T9 | **Broken** | See Undo, below. |
| T10 | **Broken** | A library used but not listed in `uses` compiles. So does an ask not listed in `asks`: the host is never asked and nothing says so. So does an ask with no handler for its answer (`newcomer.test.ts`). |
| T11 | **Confirmed**, at a price | Other inputs do run meanwhile. That makes the benchmark's own Watch wrong, see below. |
| T12 | **Broken** | A restart keeps the due time, as claimed. But one tick whose body fails stops the timer for good, a restart included, also after the cause is gone. The step rolls the due time back, the tick's id is then a `failed` input, and it is never run again. |

## Undo by triggers is not sound

Each has a test in `undo.test.ts`, on ordinary tables listed the way the prototype asks.

1. **It deletes data.** Undoing an edit of a parent row deletes all its children (`ON DELETE CASCADE`), because
   `INSERT OR REPLACE` deletes the row first. Redo does not bring them back. Shallow: an `UPDATE` fixes it.
2. **It undoes the upgrade.** Triggers from the last open are live while migrations run, so a migration's rewrite is
   recorded as part of the last user step. After "euros to cents", undoing one price turns the others back to euros.
   Not shallow: a library's `opened` runs only *after* migrations, so no library can switch its triggers off in time.
3. **It blocks upgrades.** Dropping a column of a tracked table fails, and the process does not open. The error says only
   `Migration "2_b" failed`. In plain SQLite the cause is "error in trigger ... no such column".
4. **It outlives its owner.** A table taken off Undo's list keeps its triggers and can still be undone.
5. **It misses schema changes.** A column added in a step is lost by undo until the next open. A dropped table stays gone.
6. **It cannot hold every value.** A tracked table with a blob cannot be written. 9007199254740993 comes back as ...992.
7. **It undoes half of an action that asked the host**, since that is two steps. A `busy` flag comes back for good.
8. **Bookkeeping.** Listing the sequence gives an id twice. With cells, an old id then names another note: archiving an
   undone note archives a newer one (seeds 3, 9, 10 in `cells/cells.test.ts`). Undoing a tick kills the timer, and I
   checked that a restart does not help. An audit trail on the list loses who made the change.

**Who should say what is history? The library that owns the state.** The program that opts in cannot know what a
library's row means, and with cells it cannot even choose: one table holds them all. I wrote that rule as a stranger's
library (next section). It is 67 lines, uses no trigger and no SQL, and passes C1 to C6 with undo on.

My confidence that triggers are the wrong base for Undo: high. Faults 2, 4 and 5 come from the mechanism.

## Split steps: the program this makes wrong

**The benchmark's own Watch.** The timer ticks every 30 seconds and the first scan takes 70. The second scan answers
first. The folder went v1, v2 and stayed. Watch says `v2`, then the stale `v1`, then `v2` again. The SPEC says once for
each new change (`connections.test.ts`). A restart asks all pending requests at once, so I expect it there too (guess).

**An approval.** Submit a text for review, edit it, get the "yes": the program publishes words that nobody approved.

What an author must know, and nothing in the model says:

- The state in the answer's step is not the state in the asking step.
- Two answers can come in either order.
- So put into the request what the answer is about (a revision), and compare it when the answer comes. Or allow one
  open question at a time. `cells/watch.ts` does the second with one cell, and tells each change once.

## Two files

- **Killed in the middle of a delivery: sound.** The receiver's inbox write commits first, then the sender's mark. A kill
  between them sends the message again under the same id, and the receiver drops it. It is part of the 870 kills.
- **Two senders of one program: broken.** The id is `notes.found->brief.heard/1`. It names the program, never the
  process. With two Notes processes on one Brief, the second one's messages are dropped and marked as delivered.
- **A sender whose file is made anew or restored** counts from 1 again, and is ignored until it passes its old count.
- **Hundreds of small processes**, on this box, two connections each:

| | 100 processes | 500 processes |
| --- | --- | --- |
| first open | 6.7 ms each | 5.0 ms each |
| open after a restart | 2.8 ms each | 2.5 ms each |
| extra memory | 51 MB | 195 MB |
| open file handles | 421 | 2021 |
| disk, open / closed | 165 KB / 88 KB each | 165 KB / 88 KB each |

  500 is fine here, but would pass a file handle limit of 1024. The larger cost is not speed: a timer runs only while
  someone has its file open, and no list of files exists. On Cloudflare, alarms would have to do that job (not tested).
- **A long history slows each step.** A save took 1.06 ms after 1,000 old inputs, 1.37 after 5,000 and 3.47 after 20,000.
  Both hot queries scan the whole table. Two indexes brought it to 0.78 ms. Shallow, but nothing ever trims the inbox.

## Is a typed cell enough?

Yes for these three programs. `cells/` has them with no table, no migration and no SQL. They pass C1 to C5.

| Lines | tables (builder) | cells only |
| --- | --- | --- |
| Notes | 42 | 34 |
| Watch | 46 | 37, with the one-question guard |
| Brief | 39 | 24 |

| Change of saved data | tables | cells |
| --- | --- | --- |
| a field is added | `ALTER TABLE` | a Schema default, no copy step |
| list becomes map | SQL with `json_each` | the Schema reads both shapes; the program folds the old one |
| renamed | `RENAME TO` | **starts empty, silently** |
| old code, newer data | refused | **reads it and drops the field, silently** |

So cells come closer to "no hand-made copy step", and lose the one safety that migrations gave. If Kalfa takes cells,
each needs a version that old code refuses, and a way to say its old name. Cost: a cell is rewritten whole at each
change. I did not measure that on large lists. Real tables would be the rare case, for data too big for one value.

## On Kalfa's own Ledger

`ledger/` keeps the step model and swaps the store. A handler runs as an ordinary Effect, its writes are staged in
memory, and the commit is one call. Both forms pass all or nothing, 100 saves from two live copies, repeated ids, undo,
and a real `SIGKILL` before and after each storage call (56 and 18 kills, no partial step). The two copies were in one Node
process on the memory ledger. I did not run two operating system processes, and `SqliteLedger.ts` says that two builds
over one database are not supported.

| | `local` | `remote` |
| --- | --- | --- |
| commit | `Ledger.transaction`, one entry per write | one entry per step, with an expected revision |
| where | only where the log is | any `RemoteLedger` client |
| today | not used for a program's steps, as far as I read | what today's journal does (`kalfa/program/src/JournalLedger.ts`) |

- **Kept:** the step, one run per message, two live copies (the loser runs its handler again), undo by the owner's word.
- **Lost:** tables, queries, `ALTER`, triggers, the read-only connection. State is cells.
- **Needed from Kalfa:** staging of writes, a fold or snapshot (my probe reads the whole log at each step, so it is slow
  on a long one), and a limit on step size (the Ledger's default is 2,000,000 bytes for an entry).
- **The builder is right about one thing:** the `remote` form is a journal. The `local` form keeps no packed entry.
- **A gain:** a transaction is open only for the commit, so a slow handler does not hold the store's lock.

**The in-memory store** loses `query`: a second connection to `:memory:` is another, empty database. The builder's test
is right. Every reads its due time through `query`, so I expect timers to fail there too (guess).

## A stranger's three libraries

In `stranger/`, against the public surface only.

- **History** (a second Undo): the owner makes a state with `history.cell(...)`, and only that is undone. Old images go
  back through today's Schema, so undo works across an upgrade. It went well. It could only use `Step.number`, `Cell`
  and `say`, and that was enough.
- **Limit** (at most n in a window): easy to write. But a step that says no *by failing* takes its own count back, so ten
  wrong passwords cost nothing. The surface has no write that outlives a failed step. An author must answer with an
  event, not an error.
- **Audit**: possible only by reading the kernel's private order. A trigger cannot see `Step`, so it takes "the newest
  handled row of `kalfa_inbox`", as Undo does. The surface needs a documented "current step" row.

Also missing: a hook before migrations, a way to stop two libraries from taking one name, and trimming.

## The four patterns

1. Same state name, same schema, shared in silence: **yes**, for cells. For tables the open fails loudly.
2. Old code drops what it does not know: **yes** for cells, **no** where a migration number moved.
3. Undo against state that only counts up: **yes**, for ids, timers and the audit trail.
4. Outside work inside a step: **mostly avoided** by `Ask`. The types stop a needed service, not one provided inside the
   handler, which compiles and does its work in a step that then fails.

## As a newcomer

What confused me most:

1. **Three lists must agree** (`uses`, `asks`, `inputs`), and forgetting one is silent or says only
   `effect/sql/SqlError: Failed to prepare statement`.
2. **`send` to Watch's `scan` answers `[]`.** The real answer comes later, as another step's event, tied to nothing.
3. **"The current step" is found by `max(seq) WHERE state = 'handled'`** inside a trigger, a fact about the order of the
   kernel's writes that no type or comment on the public surface states.

The mistake I came closest to making: failing in a handler to say "no", which undoes everything the step had noted.

## What should survive, and what should not

- **Keep: the handled mark, the state and the events in one commit, and the host outside it.** It is small, it stood up to
  870 kills, and it does not need SQL. Add what was missing: a check at the commit that this copy still owns the input.
- **Drop: raw SQL as the state surface, and triggers as the way libraries see each other's writes.** That is where identity,
  read-only code, evolution, undo and even atomicity leak, because the kernel cannot see what a string does. Let typed
  cells be the normal state, and let their owner say what is history.

For the owner's hypothesis: this prototype does not show that Kalfa must own a journal's machinery, nor that Effect gives
the semantics. Effect gives the plumbing. Kalfa must own message identity, ownership of a process, versions of saved
state, and what is history. No transaction gives those.

## What this cannot tell us

- Power loss, a torn write or a full disk. `SIGKILL` keeps what the operating system holds.
- Cloudflare. Nothing ran on a Durable Object. The two-copies break may not happen there, since the platform means to run
  one object at a time. The Ledger probe ran on Node only, and on the published 0.2.0: its source differs from this
  branch's in several files, though both have the transaction.
- The two-copies count changes from run to run (6, 10, 17, 17). That it happens did not.
- I tried to interrupt a sender between the commit and the host call. The step runs in one go with no point to land in,
  so I dropped that test. It shows nothing either way.
- The three shallow fixes are tested one by one, not reviewed as a design. The connection id, the timer and the migration
  order have no fix here.
- Steps with several host calls in a row, programs with big state, and how any of this reads to a person.
