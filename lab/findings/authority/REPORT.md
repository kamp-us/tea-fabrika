# After a restart, who decides that an input committed?

**In nine of the fourteen models, one record decides, and nothing else on disk holds progress of its own.** In the other
five more than one place does: sql, cluster, workflow, today's product, and the ledger candidate. The ledger candidate is
the mildest: its two places hold two different facts, accepted and done.

**Decision 0004 is right about what it saw, and too wide in what it bans.** "Two durable models side by side" is true of
`cluster` and `workflow`. It is not true of upstream's `Activity` over our own record. And by the reason 0004 gives,
today's product has a milder case of the same fault: the engine keeps its own mark for "done" beside the step's answer.

**Every model passes the undo twins (C7).** Undo's history is in the same atomic write as the step, in all of them.

## Latest

- **Today's product: the handler runs again, and a second result is never saved.** Same code, same version, and a service that
  is away while the host opens again, just before the receipt. The one saved result stood in every case. Whether the
  **next ordinary input** works depends on how the step asks the service:

  | The service, during recovery                  | Receipt missing: next input                            | Receipt saved (control) |
  | --------------------------------------------- | ------------------------------------------------------ | ----------------------- |
  | is there                                      | works                                                  |                         |
  | is away for one try, the step dies            | works, after one restart                               |                         |
  | stays away, the step **dies**                 | **fails with `NoProcess`: the process ended for good** | works                   |
  | stays away, the step fails with a typed error | works                                                  |                         |
  | stays away, asked **through a tool**          | works, and the service is not asked again              |                         |

  Test: `kalfa/recovery.test.ts`. [More](#fault-1-exactly).

- **Changed code is a separate case, and a host that names versions does not let it in.** Opened with the new code under a new
  version name, the process does not open, and the old version goes on with no harm (same file). My changed-code tests give both codes the
  same version name, so they stand only for a host that names none. For a job like Notes, issue 3726 rules that it keeps its
  version until it ends.
- **An edit to the disk and a crash are now counted apart.** [The table](#trusted-when-they-differ-and-can-a-crash-make-them-differ).
  No kill separated the places of `sql`, `cluster`, or a `component` step and its snapshot. Kills do separate places in
  `workflow`, `ledger`, `record` and today's product, always in the order they are written. **The snapshot fault that
  `record` and `component` fixed was never reached by a kill, only by an edit.**

- **The snapshot fault is fixed in both candidates.** This study found that `record` and `component` trusted a snapshot
  over their own records. Both changed after the first push here. Rerun at `e330e90` and `04f32e6`: the records decide.
- **Weaker than first reported: today's two marks for "done".** The window is real, but the product knows it: its own law
  J7 and its page on recovery describe it. Ending the process is not special to it. A message whose code always dies ends
  the process with no crash too. What the window adds: a step that is **already done** can still cause that end. See
  [the exact finding](#fault-1-exactly).
- **A correction to the first message sent from here.** It said crashes do not part the two places in `workflow`. True for
  crashes. But they part in normal running, with no crash at all: `redteam/workflow/two-models.test.ts`, tests 1 and 3.
- **`tx`, `atom` and `reading` have one durable authority, and still lose answered saves when two copies are alive.** Their
  memory decides what the next place is, and the store does not refuse a place that is taken.

## How it was tested

**Put one part back, alone** (`parts/parts.ts`). One process takes four inputs. The folder is copied after two (early) and
after four (late). One durable part of the late copy goes back to its early self, or is emptied. Then the program opens and
answers five questions: what it shows, what it does with the last two inputs when they come again, what undo and redo do,
what a new save does, what is on record.

- **decides**: it looks as if the whole folder was put back. The commit is there.
- **same**: it looks as if nothing was put back. That part is a copy, or is made again from another part.
- **parted**: neither. Two places hold progress, and now they disagree.

This is an edit to the store, not a crash. It shows where progress is kept, not how often it goes wrong. Where a model also
parts without an edit, the text says so.

**Two live copies** (`copies/`), **snapshots** (`snapshots/`), **a kill before each of today's six commits** (`kalfa/`), **changed
code** (`changed/`), and the checkers' own tests, rerun.

## The table

Places in **bold** hold progress of their own. Candidates are at `record` `e330e90`, `component` `04f32e6`, `ledger` `76d648b`.

| Model     | What decides that an input committed                                    | Read at start by                                                       | That part put back alone                                            | Every other place that holds progress                                                                                                 | Same atomic write?                                                               | Who owns recovery and upgrade                                         |
| --------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| tx        | the key `<id>/log/<n>`                                                  | `contenders/tx/kernel/Process.ts:85`                                   | decides                                                             | memory only: the next number, the open refs                                                                                           | yes: handled ids, connection cursors, undo and events are in the record          | ours                                                                  |
| atom      | the key `<program>/<id>/step/<n>`                                       | `contenders/atom/kernel.ts:122`                                        | decides                                                             | memory only: the next number, the live atoms                                                                                          | yes, the same                                                                    | ours                                                                  |
| reading   | a line in one file                                                      | `findings/reading/kalfa/Process.ts:164`                                | decides                                                             | memory only                                                                                                                           | yes, the same                                                                    | ours                                                                  |
| eventlog  | a `journal` row                                                         | `contenders/eventlog/kernel.ts:284`                                    | decides                                                             | memory only: the states, and each connection's place in the log                                                                       | yes: undo is in the commit                                                       | ours                                                                  |
| service   | a `step` line that names the input                                      | `contenders/service/kernel/Process.ts:101`                             | decides                                                             | in the same log: accepted inputs, and outside answers, each a line of its own                                                         | the step is one line. The others are earlier lines                               | ours                                                                  |
| ideal     | a `journal` line                                                        | `contenders/ideal/kalfa/Process.ts:119`                                | decides                                                             | in the same journal: outside answers                                                                                                  | the step is one line                                                             | ours                                                                  |
| atlas     | a `journal` line                                                        | `findings/atlas/synthesis/kalfa/Process.ts:134`                        | decides                                                             | in the same journal: accepted inputs and answers. Memory: inputs that died in this life                                               | the step is one line                                                             | ours                                                                  |
| record    | a `kalfa_record` row                                                    | `state/Journal.ts:354`                                                 | decides, with a snapshot too                                        | `kalfa_snapshot`, a copy: same                                                                                                        | no, written later, and checked at open                                           | ours                                                                  |
| component | a `steps` row                                                           | `kalfa/Process.ts:227`                                                 | decides, with a snapshot too                                        | `snapshots`, a copy: same                                                                                                             | yes, and checked at open                                                         | ours                                                                  |
| ledger    | the newest `steps/` entry, whose cursor says which message was the last | `kalfa/Store.ts:145`                                                   | same: made again from the inbox                                     | **`inbox/`**: parted. `snapshots/`: needed, and its loss is loud                                                                      | no: accepted first, then the step                                                | ours                                                                  |
| sql       | `kalfa_inbox.state`                                                     | `contenders/sql/kernel.ts:329`                                         | parted                                                              | **the program's tables, `sequence`, `undo_log`, `kalfa_outbox`**: each parted. Not tested here: cells, asks, deliveries               | yes, one SQL transaction. The delivery mark is not: it sits in the sender's file | ours. Tables move with upstream's Migrator, one mark for each library |
| cluster   | upstream's reply row, one for each request                              | upstream's message storage (unique on `request_id, kind`)              | parted                                                              | **`cluster_messages`, `kalfa_state`, undo's row in it**: each parted                                                                  | yes, one SQL transaction (`WithTransaction`)                                     | two owners: messages and replies are upstream's, state is ours        |
| workflow  | upstream's reply rows, one for the run and one for each activity        | upstream's engine. The step is `contenders/workflow/kernel.ts:113-149` | parted                                                              | **`cluster_messages`, `kalfa_state`, undo's row in it**: each parted                                                                  | each step yes. A run of several steps is several commits                         | two owners, as in cluster                                             |
| today     | the `step_ok` entry in `journal/`                                       | tea's fold, an outside package (`@demlik/tea` 0.40.1)                  | the journal as a whole: same, since it is made again from the inbox | **`inbox/`**, **the `confirmed` entry**, the `applied` entry (the state again), `processes/`, and the inbox reader's cursor in memory | no: six commits                                                                  | two owners: tea for the journal, Kalfa for the inbox and the lives    |

Raw output for each row: `results/parts/`. Held by `parts/*.test.ts` (17 tests).

"Same" for `ledger` and today's journal needs care. The handlers ran again from the inbox and gave the same result because
these handlers always do. A handler that asks the world gets a new answer. So the inbox decides **that** a message is owed,
and the step entry decides **what came of it**. Those are two facts, and one authority for each.

The ledger candidate's own report agrees (its section 4: each step entry holds the place in the inbox it answers, and an open
goes on from there). The merged copy on `claude/jolly-brown-9zpbsj` is the same as `76d648b`.

## Trusted when they differ, and can a crash make them differ?

Two questions, and the answer to one says nothing about the other. The first is an edit to the disk (`parts/`, `snapshots/`). For the second
(`crash/crash.test.ts`, output in `results/crash.txt`), one save was killed at storage call 1, 2, 3 and on, until a whole save fit.
The dead folder was then read straight from disk, with no program opened.

| Model                       | If they differ, which is trusted at open                                                | Did any kill make them differ?                                                                   | What a kill can leave                                                             |
| --------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| tx, atom, reading, eventlog | only one place on disk                                                                  | cannot arise                                                                                     | the step, or no step                                                              |
| service, ideal, atlas       | one log. Accepted inputs and outside answers are earlier lines in it                    | not between copies: the lines are different facts                                                | an accepted input or an answer, with no step yet                                  |
| record, with a snapshot     | the records. A snapshot that does not match them is dropped                             | **yes, one way**: the snapshot is behind                                                         | the step without its snapshot. Never a snapshot ahead of the records              |
| component, with a snapshot  | the steps, the same                                                                     | **no** (12 kills)                                                                                | both or neither                                                                   |
| ledger                      | the cursor in the newest step                                                           | **yes, one way**: accepted, not done                                                             | the inbox entry without its step. Never a step without its inbox entry            |
| sql                         | no single one: each table is trusted for its own part                                   | **no** (48 kills)                                                                                | mark, note, sequence, undo and event, all five or none                            |
| cluster                     | no single one: the reply for "done", our rows for the state                             | **no** (52 kills)                                                                                | reply, notes and undo, all three or none                                          |
| workflow                    | no single one, as in cluster                                                            | **not the step's reply and our rows** (44 kills). **Yes for the run's reply**, which comes later | a step that is done in a run that is not. The run goes on from the stored step    |
| today                       | `step_ok` for the result, the last `applied` for the state, the receipt for "run again" | **yes, one way**, at each of its commits                                                         | accepted only; or with the result; or with the state too; or with the receipt too |

**So the `parted` verdicts for `sql` and `cluster` are about edits, and only that.** In `workflow` the step's own commit held too. Its
two places part by what the author writes, with no kill (next section).

The kills are in one process or a child process, on SQLite. A torn disk or a power cut was not tried. The larger sweeps are the
C4 and C7 suites, which check what a person sees after the kill, and pass for all of these. The ledger candidate's own snapshot has
a test of its own for a stop between any two of its writes (`test/guarantees.test.ts:420`, read, not run).

## When two places disagree

Every row here is an edit to the disk.

| Model                             | What was done                          | Who wins                  | What a person sees                                                       |
| --------------------------------- | -------------------------------------- | ------------------------- | ------------------------------------------------------------------------ |
| sql                               | `kalfa_inbox` back                     | the tables                | the save applied once is applied again: "three" twice                    |
| sql                               | the program's table `note` back        | the mark                  | "done", and the note is gone for good. A resend does nothing             |
| sql                               | `undo_log` back                        | the log                   | undo takes back the wrong step                                           |
| sql                               | `sequence` back                        | neither                   | every new save fails                                                     |
| cluster, workflow                 | engine's messages back                 | the state rows            | the save is applied twice                                                |
| cluster, workflow                 | engine's replies back                  | neither                   | a resend gets no answer                                                  |
| cluster, workflow                 | state rows back                        | the engine                | "done", and the note is gone for good                                    |
| cluster, workflow                 | undo's row back                        | undo's row                | undo jumps two saves back                                                |
| ledger                            | `inbox/` back                          | the cursor                | a new message is answered with another message's outcome, and never runs |
| ledger                            | `snapshots/` gone                      | nobody                    | the process does not open, and says why                                  |
| today                             | `inbox/` back                          | the cursor in the journal | no answer to anything new                                                |
| today                             | `processes/` emptied                   | the lives                 | a new empty process. The old journal is still there, and nobody reads it |
| record, component, before the fix | records back, newer snapshot kept      | the snapshot, in silence  | steps with no record are back, and a resend applies twice                |
| record, now                       | a wrong word written into the snapshot | the snapshot              | the wrong word. This edit is not caught                                  |
| component, now                    | the same                               | the records               | the right word                                                           |

### Disagreements that need no edit

- **workflow.** A handler that reads state between two steps reads it again on every wake, after its own step changed it: one
  input, no crash, applied twice. Undo puts a row back under a run that already recorded its result: the last item is sold
  twice. (`redteam/workflow/two-models.test.ts`, 6 of 6 pass.) This is the clearest case of what 0004 describes.
- **cluster.** Upstream's own `MessageRetention` deletes old replies. The same key then runs a second time
  (`redteam/cluster/tests/retention-and-life.test.ts:15`).
- **sql.** A handler that runs `COMMIT` leaves half a step (`redteam/sql/step.test.ts:23`). Two system processes on one
  file both run one message (`:147`). A sender's file put back from a copy is ignored by its receiver until it passes its
  old count (`redteam/sql/connections.test.ts:34`): across two processes, the receiver's memory of the sender wins.
- **ideal** has that last fault too: a sender that was wiped is not heard (`redteam/ideal/breaks/connections.test.ts:122`).
  One authority for each process does not give one authority for a pair.
- **today**: the next section.

### Memory as a second place: two live copies

Two copies open one folder and take turns to save, as in a deploy where the old host is not gone yet
(`copies/copies.test.ts`, output in `results/copies.txt`).

| What happens                                                                           | Models                                                |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **Saves that were answered "done" are lost.** The older copy writes over the newer one | tx, atom, reading                                     |
| The older copy is refused and stops                                                    | eventlog, component                                   |
| The older copy is refused once, reads again and goes on                                | ideal, atlas                                          |
| The older copy catches up first. All saves kept, all answered                          | service, record, sql                                  |
| All saves kept. Some senders heard nothing in 8 seconds                                | today, ledger (always), cluster, workflow (some runs) |

The lab's harness uses a clock that stands still in part, so the silence in the last row may be the harness. The ledger
candidate's own test on a real clock gets its answers. `cluster` loses saves as shipped when the copies are busy at the
same time: both hand out the same message ids (`redteam/cluster/copies/copies.test.ts:39`). My turns were too slow to hit it.

### Code changed under an accepted message

| Model                              | A message accepted by old code, opened by code that cannot take it                                                    |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| atlas                              | waits, also past other messages, and the old code takes it later (`changed/atlas.test.ts`)                            |
| component                          | the waiting Command is put aside, and it is said (`test/evolution.test.ts:125`)                                       |
| ledger                             | refused on the record, the sender is told (`test/guarantees.test.ts:136`)                                             |
| service, sql, cluster, workflow    | answered as failed for good. The old code does not get it back (their checkers' `evolution` and `stored-inbox` tests) |
| today                              | passed over for good, and the journal never names it. See below                                                       |
| tx, atom, eventlog, ideal, reading | hold no accepted, unfinished input: the sender still has it (read in the source, not run)                             |

## Undo twins (C7), everywhere

Two processes show the same notes and were changed in a different order, so undo must differ. Each ran with no kill, with
a reopen before the undo, with a kill after every operation, and with a reopen and then a kill at storage calls 1 to 6, 8, 12 and 20 of
each undo and redo. **15 model variants pass. No failures** (`c7/`, 16 tests). The control, a model that keeps undo's
history in memory, fails, and only after a reopen. So the test can see the fault.

What undo does when a state was renamed, or was written outside a tracked step, is another matter. Many models fail there.
That is a disagreement between undo's history and the state, not about who committed. See the checkers' `undo` tests.

## Today's product

**Several authorities, one table.** Six commits for one message, all in `ledger_entries`:

| #   | Entry              | Written by                  | What it decides                                           |
| --- | ------------------ | --------------------------- | --------------------------------------------------------- |
| 1   | `inbox`            | Kalfa                       | the message is accepted                                   |
| 2   | `message(input)`   | tea                         | the process took it. Its place in the inbox is saved here |
| 3   | `applied`          | tea                         | the step is owed                                          |
| 4   | `message(step_ok)` | tea, holding Kalfa's result | **what came of the step: its answer, events and writes**  |
| 5   | `applied`          | tea                         | the state after it, whole                                 |
| 6   | `confirmed`        | tea                         | the step is not owed any more                             |

- **Kalfa's step result decides the outcome.** Killed before entry 4, the code runs again and the new answer is saved. Killed
  after it, the first answer stands (`kalfa/today.test.ts`, one case for each commit).
- **The engine's saved model decides the state.** With the word in entry 5 changed on disk, the program sees the changed word and
  the record of events still says the first one. With entry 4 changed it is the other way round (`kalfa/state.test.ts`).
  A crash cannot cause that. It shows that the two are not compared.
- **The engine's receipt decides whether the code runs again.** Killed after entry 4 or 5, a step that is done runs again,
  and its result is thrown away. Outside work in it is done again too, unless it goes through a tool.

### Fault 1, exactly

**A step that is done can still end its process, when two things both happen:**

1. **The host stops between entry 4 and entry 6 of that step.** That is two commits. I made it with a kill. The product's
   recovery page says a defect, a deploy or a hard stop can fall there. I did not test a clean stop, nor measure how long the
   window is open.
2. **After the reopen, the step's code dies each time it runs**, until the restarts are used up. The code may have changed, on a host that names no
   versions. It need not: the same code dies just as well when something it depends on has changed. Without the stop, code that dies does no
   harm to a step that is done (the control in `kalfa/today.test.ts`).

**With a tool in the step the entries come in another order**: the receipt is written before the last state entry, not after. The
window is still two commits wide.

**The smallest test** is `kalfa/window.test.ts`: one message, one kill, one reopen. The step ran four times, since the lab's
host allows three restarts. The count is the host's choice.

**What a person sees.** The result of the step is there and stays: its state, its event, its answer. Then the process is
gone. The next message fails with `NoProcess`, also with the old code back. While the restarts run, a sender just waits.

**Why it is weaker than I first said.**

- **The same end comes without the window.** Stopped before entry 3 or 4, or not stopped at all, a message whose code always
  dies ends the process in the same way (10 cases, one result). That is the restart policy doing what its page says.
- **The product's laws name the window.** J7 in `kalfa/program/src/internal/recovery.test.ts:1-5`: a life cut between the answer and
  its confirmation runs the body again, and the first answer stands. `docs/explanation/about-recovery.md:6-13` and
  `docs/reference/Program.md:145` say the same. So the second run is a choice, not an oversight.
- **Answers from tools are kept** (law U14, same file), so a step that does outside work through tools does not do it twice.

**One saved result, always.** In all seven cases of `kalfa/recovery.test.ts` the journal holds one `step_ok` for the message, and
its event and its state are there once. The fault is about the process going on, never about a doubled result.

**What stays.** I found no law for a second run that **dies** after the first answer was kept. J7's second runs end well, and
J3 is about a step with no answer yet. The recovery page says running again is harmless. Here it is not: work that is
finished takes the process with it.

**Not every death ends a process.** When a saved state does not fit the new code's schema, the restart stays owed, and the old
code opens the process again (`contenders/today/test/t07-evolution.test.ts`, "that mistake can be taken back"). And the
product can hold a process for a person to restart (`holdOnExhaustion`, `docs/reference/ledger.md:209`). The lab's host
does not use that, and I did not test it.

**Fault 2: an accepted message is passed over.** Kill after entry 1. Open with code whose input has another name. The first life
dies on the message. The next life goes past it, because the reader's place is in the host's memory. One more message,
and the saved place moves past it too. The old code never gets it back. Going past a message that does not fit is on
purpose (`kalfa/program/src/InboxLedger.test.ts:440`). That it depends on memory is the point here: if the host stops
**before** one more message comes, the old code does get it.

**A likely repair for fault 1** (believed, not tried; it would close the window, not change what a dying message does): tea can save an answer and its receipt in one entry (`answerTo` on a
message, in its log format). Kalfa already uses it for hand-offs (`kalfa/program/src/internal/process.ts:702`), and not
for steps. The recovery page says no storage can write the end and the outside world at once. True, but entries 4 and 6 are both
in our own store.

## Decision 0004 against the evidence

Its stated reason was "two durable models side by side". In the study behind it, that meant two places that say how far the
work is, with two upgrade stories and two ways to fail. So it has two parts: **two places**, and **two owners**.

|                                                 | Models                                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Two places and two owners: what 0004 describes  | cluster, workflow                                                                                                   |
| Two places and two owners, by 0004's own choice | today: tea's journal and receipts, beside Kalfa's inbox and lives. Milder: one table, and no saved outcome was lost |
| Several places, one owner                       | sql (joined by one transaction), ledger (two facts, joined by a cursor)                                             |
| One place                                       | tx, atom, reading, eventlog, service, ideal, atlas, record, component                                               |
| An upstream piece, and still one place          | upstream's `Activity` over our own record                                                                           |

**`Activity` without the engine, checked.** `redteam/workflow/lifted.ts` keeps an Activity's answer wherever we say. Over one
journal table (`lifted/lifted.test.ts`): after a restart the host is not asked again. Lose the answers of finished inputs,
and nothing changes. Lose the answer of an unfinished one, and the host is asked once more, as for any call whose answer
never came. Upstream leaves no row of its own. Recovery and format are ours.

**So the ban names products, where the fault is about places.** It bans too much: `Activity` comes from the module it names. It
also bans too little: nothing in it would catch sql's five places, a trusted snapshot, or today's receipt.

### A rule that a test can check

> A process has one durable record, in a format we own. A step is one atomic append to it. Everything else on disk is a copy.

1. **Put each durable part back, alone.** It must look like a whole rollback or like none. (`parts/`)
2. **Delete every durable row that code outside this repository owns.** Nothing may change. This is 0004's ban, said as a test:
   `cluster` and `workflow` fail it, the lifted `Activity` passes. Today's product fails it too: with tea's journal gone
   it does not open. sql's migration marks (upstream's Migrator) were not tried.
3. **Kill after the step is saved, and open with a service that the step needs away for good.** The next
   ordinary input must work. Today's product fails when the step dies: its law J7 lets the code run again, and that run can
   end the process.
4. **Two live copies.** No answered save is lost. `tx`, `atom` and `reading` fail.

A model with an inbox needs one more line: accepted and done are two facts, each with one place, and the place of "done" may
never name a message that the inbox does not have.

**What this means for the wording.** I recommend that the final report keeps the ban's result for `Workflow` and `Entity` as the holder
of our state, and gives the rule above as the reason, so that `Activity` is allowed by the same rule. Cost: one record
changed, and tests 1 to 4 run on whichever model wins (about a minute). How sure: high on what the ban should catch, since
each line has a model that fails it. Medium on test 1 as a permanent check, since it needs a list of the parts.

0004's first sentence, that every state is a tea machine, is a separate claim. Nothing here needs it: nine models have one
authority without tea. Nothing here refutes tea either: today's faults come from two entries where one would do.

## Shown, and believed

**Shown by tests here:** every verdict in the table's "put back" column, the disagreements, C7, two live copies, today's six
commits and two faults, the lifted `Activity`.

**Shown by others' tests, rerun here and passing:** the ones cited from `redteam/` for sql, workflow, cluster, tx, atom,
service, ideal and eventlog (223 pass, 34 fail as their authors expect), and today's `kills`, `beyond`, `t07` and `t09`. Two of
the `kills` tests ran out of their 20 seconds once, when the machine was busy. They take 17 seconds each alone, and pass.
The candidates' own suites were not rerun. Where I cite one, I read the test.

**Read in the source, not tested:** the ownership column, the "same atomic write" column, and which code reads at start.

**Believed:** the `answerTo` repair. That real stores lose one part alone rarely. That it matters all the same, since a
retention job, a partial restore, or a table moved by hand does just that.

## What this cannot tell us

- **How often two places part in real use.** Most verdicts here come from an edit to the disk.
- **Anything about Cloudflare.** All of this is SQLite and files on one machine. 0004 also worried about an engine that keeps an
  object awake. I did not look at that.
- **Tables the scenario did not move**: sql's cells, asks and deliveries, and the timers of every model.
- **Pairs of processes, evenly.** I cite cases for sql and ideal, and ran no such test over every model.
- **Whether the wider rule is worth its price in speed or lines.** Others in the lab measure that.
- **Upstream's next version.** `Activity` works alone through a seam marked unsafe (`WorkflowEngine.makeUnsafe`). It may move.
