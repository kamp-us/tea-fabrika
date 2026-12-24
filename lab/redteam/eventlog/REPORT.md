# Second opinion: eventlog

## The answer first

- **The write path is sound.** One step is one conditional append, and I could not tear it. It passes all six properties
  of the shared suite on real SQLite (25 seeds), 30 real `SIGKILL`s, two live OS processes on one log, and an interrupt
  at each of 60 scheduler turns.
- **The read path, "state is a fold", is where it breaks.** The kernel has a silent bug in how a fold applies events
  (F1). More silent errors come from the split between saying an event and folding it (F2 to F9).
- **The model does not scale without a snapshot, and the builder's numbers hid that.** The builder timed a log of tiny
  counters. The builder's own Notes with 30,000 kept notes takes 3.6 seconds to start, and with 100,000 it takes 43.
  Each `undo` costs the same again.
- **A snapshot fixes the time and takes back the main benefit.** State has a stored name, shape and version again. I
  built one: four of the evolution and identity problems the model claimed to avoid came back (S1 to S4).
- **"Upstream `effect/eventlog` could not be used at all" is too strong.** `EventLog` is a poor fit for a fold. But
  `EventJournal` alone works as the store: the builder's kernel passes the suite on it, unchanged. It brings nothing
  that a small table does not, so not using it is still right, for another reason than the one given.
- **Undo is weaker than "holds".** In a program with a timer or a background writer it does the wrong thing (U1, U3).

A test name in parentheses is in this folder. 38 counterexamples run, and each fails with `RED=1`. What I believe and
did not run is marked **belief**.

## The twelve questions

| | Builder | My verdict | Why |
| --- | --- | --- | --- |
| T1 all or nothing | holds | **confirmed**, weaker for a careless fold | Suite C1. A fold that uses `push` leaves a failed step's write visible (F3). The types allow it. |
| T2 crash at every point | holds | **confirmed** | Suite C2 and C4 with SQLite, and K1, one run: 30 kills, 853 commits, none lost, torn or doubled. 6 had landed unanswered and were sent again. |
| T3 interruption | holds | **confirmed** | I1: three saves interrupted at each of 60 turns, with a slow store. Memory and disk always agreed. |
| T4 concurrency | holds | **confirmed** for writes | Suite C5, and K2: two OS processes, 800 inputs, no id twice. Weaker: a stale copy goes on answering questions from old state (P3), and a mutating fold makes two processes share state (F4). |
| T5 restart in a host call | holds, for a read | **confirmed** | The host is asked again. A host call that changes the world is still not answered by the model. |
| T6 same message twice | holds | **confirmed**, weaker at the host | Suite C3. The same id twice at once asks the host twice (P2). |
| T7 a, b, c, d, f | holds | **confirmed only while there is no snapshot** | With one, list to map is silent garbage if the author forgets a number (S1). |
| T7 e old code, new data | breaks, holds with a guard | **broken, and the guard is weaker than claimed** | E1 to E6, below. |
| T7 worst case | breaks | **confirmed**, and there is a worse one | Changing a fold rewrites the past with no event changed at all (F9). |
| T8 identity | holds, one break | **broken** in more ways | Reordering `.on` lines changes the state of a stored log (F2). Two `Sequence`s with one name share a counter (P8), two `Undo`s share a stack (U5), and a log does not know its program (E6). |
| T9 undo | holds | **weaker than claimed** | Correct in a program with no other writer. U1 to U7 otherwise. |
| T10 types | holds | **confirmed**, one hole | `tsc` is clean and the `@ts-expect-error` lines are real. A step input whose stored and decoded types differ compiles and is then always refused (P6). |
| T11 a slow step | holds with `gather` | **broken** | A slow scan that ends late tells old news as new: `deleted, modified, deleted` for one deletion (P1). The builder's test gave both scans the same answer. |
| T12 time | holds | **confirmed**, broken with undo | After an undo the timer never scans again and spins without waiting (U1). I did not test a wall clock that jumps back. |

The laws in `saved-state.md`:

- **A stop at any step is the same run as no stop: kept** (C2, C4, K1). Two ways to break it: a fold that reads the
  clock (F5), and an `emit` from a fiber the step left behind, which is in memory and never on disk (F8).
- **A replay never repeats outside work: kept** for a repeat that comes later, not for two at once (P2).
- **Fail loudly, never drop data: half kept.** Data is never dropped, and that is the model's best property. Failing
  loudly is not kept: E1, E3, E5, E6 and F7 are all silent.

## The conformance suite

`conformance.test.ts` drives the builder's kernel and programs on a real SQLite file. Each `Journal` call is one SQL
statement in its own transaction, so counting at `Journal` hides no window. A connection's read counts too. I checked
that a kill at call 1 stops the step, and that a kill at calls 2 to 4 lands in the connection's work.

| Property | Result, 25 seeds of 40 operations |
| --- | --- |
| C1 to C6 | pass, with the two choices below settled |
| Programs exactly as built | 21 of 25 seeds part, seed 5 at its first operation |

Two program choices, neither a property of the model:

1. **Watch's `scan` also says `changed`.** The suite's `scan` only says `scanned`. The SPEC allows either reading:
   defensible. The adapter adds a `look` step of five lines.
2. **Brief takes the answer to a search as the full list.** A search for "tea" replaces everything Brief knows (seed 1).
   The SPEC says "the full list", so this is a **shallow defect**. The fix is one condition in `heard`. A connection
   can not filter, so the receiver has to.

The kernel leaves one thing open that an adapter must settle: nothing says who runs `pump`, or when.

## What only the split "event, then fold" allows

All in `breaks/fold.test.ts`.

- **F1, the worst one: events of one step are applied in the order of the fold's `.on` lines, not the order said.** Each
  `.on` wraps the last one and walks the whole commit again. So "remove x, add x" in one step loses x, and the same
  events in two steps keep it. Nothing warns. **This is a bug, not a property of the model.** The fix is one walk over
  the events with all cases (about ten lines, F1b). It changes the state of logs already written, so it is cheap only
  before the first real log.
- **F2.** For the same reason, reordering `.on` lines changes the state of an existing log.
- **F3, F4.** A fold that mutates breaks T1 and T4, because the cache and `initial` are handed out by reference. This
  matters since the fast way to write a list fold is `push`, and the safe way, `[...list, item]`, is the one that takes
  43 seconds. The surface offers no third way.
- **F5.** A fold that reads the clock gives another state after a restart. A fold is a plain function, so nothing can
  catch it.
- **F6.** The kernel's own `commit.at` is 0 while the step runs and the real time after it. Watch's `lastScan` has this
  shape. Small fix: take the time before the step.
- **F7.** An event nobody folds is stored and the caller is told "Success". A program does not list its folds or its
  events, so the kernel can not warn.
- **F9.** A new fee in a fold changes every past balance. This is a property of the model. Rules that can change belong
  in the step, with the result in the event. Nothing in the surface says so.
- **F10.** A state made inside a step (the builder's own "state per key in a loop") is folded from the start each time.
  The cost is small for a light fold: 2.3 ms per step at 100,000 commits.

## Undo

All in `breaks/undo.test.ts`.

- **U1. Undo stops a timer for good.** The timer names its next scan after the last one. Undo takes the last scan away,
  so the next id is one already spent, the log answers it, no scan happens, and the loop goes round with no wait.
- **U2.** Undoing a scan makes Watch tell the same change twice.
- **U3. The unit of undo is the last commit, not what the person did.** A library's background commit is on top: undo
  takes back the heartbeat, and a heartbeat between undo and redo kills the redo.
- **U7. Naming that commit in `except` does not help.** Then undo reaches behind it and leaves a state no step would
  allow: a purse below zero. So a background commit has no right setting. This is a property of undo by retraction.
- **U4.** Editing `except` in a later version bends the history: a step can no longer be undone. `Undid` carries a
  number, and the stack pops its top without looking at it. **Belief:** removing that number instead would repair it.
- **U5.** Two `Undo`s in one program share one stack. `Undo.make` takes no name.
- **U6.** Any library can take back any commit, since `Retracted` is a public event with no owner.

What a library that knows nothing of Notes needs from an event:

| | Retract | Compensate |
| --- | --- | --- |
| What it needs | the commit number, and a list of events that are only answers | an inverse for every event, written by the program's author |
| The event's shape changed since | **works** (U8b): it even heals a commit the new code can not read | **stuck for good** (U8): the old event does not decode, and it dies as a defect, not a typed error |

So the builder's choice of retraction is right between the two.

## Evolution and rollback

All in `breaks/evolution.test.ts`.

- **E1. Rollback without the stamp: a confident wrong answer, stored.** Old code says `missing` about a note that
  exists. Nothing is dropped, so going forward again shows the note, but the wrong answer has been said.
- **E2. Rollback with the stamp: locked out by one question.** The stamp is on every commit of the new version. After one
  `find`, whose event old code reads well, old code refuses the whole process.
- **E3. The stamp does not guard connections.** `connect` never looks at it. A reader on old code skips a renamed event
  of a sender that did raise its version, and reports 0 delivered with no error.
- **E4.** When the reader is updated, the skipped message arrives after newer ones, and Brief goes back in time. This
  needs a sender rolled back in between, so it is rarer than the others.
- **E5.** A new required field is not refused at the start. Steps that read fail one by one, steps that only write go on.
- **E6.** Another program can open the log and write into it.

**Is the stamp enough? No.** The root is that a program never says which events it knows. If it did, the kernel could
refuse an unknown name at the start. E7 builds that on the public surface: it catches E1 and E6, lets E2 through, and
needs no number that a person must remember. It does not help with a change of meaning, and it needs each library to
list its events.

## Time and size

SQLite file, one new Node process per row, `size/start.run.ts`. The rows of 1,000,000 and 30,000 are the middle of three
runs, the others are one run. `keep`: every commit saves a note that stays. `churn`: save, then archive. `ids`: one
counter, as in the builder's probe.

| Log | Commits | Text, MB | Read and parse, ms | First fold, ms | Heap, MB | One undo, ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ids | 10,000 | 1 | 11 | 30 | 4 | 3 |
| ids | 100,000 | 13 | 205 | 98 | 33 | 12 |
| ids | 1,000,000 | 134 | 3,718 | 933 | 318 | 122 |
| churn | 10,000 | 2 | 13 | 37 | 5 | 7 |
| churn | 100,000 | 18 | 261 | 128 | 43 | 36 |
| churn | 1,000,000 | 183 | 4,564 | 1,429 | 418 | 320 |
| keep | 10,000 | 2 | 15 | 120 | 7 | 93 |
| keep | 30,000 | 7 | 69 | **3,648** | 18 | **3,610** |
| keep | 100,000 | 23 | 275 | **43,219** | 56 | **44,747** |
| 1,000 notes, then `find` each time | 10,000 | **575** | 2,783 | 21 | 941 | 6 |

- **The first limit is the fold, not memory.** The builder says memory, at about a million commits. For the builder's
  own Notes it is time, at about 30,000 notes, because `[...notes, note]` copies the list for every old commit. The
  builder met this in Undo (9.6 seconds) and fixed it there, and did not try Notes.
- **Folds are synchronous,** so an undo at 100,000 notes stops everything in that Node process for 45 seconds.
- **A question costs storage for ever.** `found` holds the whole list. 9,000 questions about 1,000 notes are 570 MB.
- **A connection starts from 0 after every restart.** With nothing new it still sends all: 360 ms at 100,000 messages
  (`size/more.run.ts`).

### A snapshot

The builder has none. `snapshot/spawn.ts` rewrites only `spawn`: a snapshot beside the log holds the position, the spent
ids, the retracted commits and each listed fold's state under its name and a version. It gives the same state as the
full fold in 40 drawn runs of 40 steps, with undo and redo across it (S0).

| | From the log | From a snapshot |
| --- | --- | --- |
| churn, 100,000 | 243 ms, 40 MB | 28 ms, 15 MB |
| churn, 1,000,000 | 2,626 ms, 390 MB | 633 ms, 141 MB |
| keep, 30,000 | 3,383 ms | 13 ms |

(One run each, on an in-memory store, so not to be compared with the table above.)

- **At a million commits the snapshot is 34.8 MB, and 34.8 of that is spent message ids.** The states are 1 kB. So the
  growing part is the ids, not the state. An index in the store answers "have I seen this id" with no memory.
- **What comes back:** the state's shape is stored, so list to map is garbage if the number is not raised (S1). A
  corrected fold keeps its old wrong state (S2). Two libraries with one fold name read each other's state (S3), which
  the model had made harmless. A `Set` comes back empty, so a state needs a schema (S4).
- **What gets better:** forgetting is repairable. The log is still there, so raising the number gives the right state at
  the cost of one full fold.
- **The log can never be cut** at the snapshot: an undo that reaches behind it needs the old commits (S5), and so does a
  connection that has not delivered yet.

So the builder's guess is confirmed, with a price it did not name: the author must raise a number for every changed fold,
and forgetting is silent.

## Can upstream do this?

`upstream/`. I checked each claim of the builder's report.

| Claim | Verdict |
| --- | --- |
| `EventLog` has no fold: state is what a handler writes | true |
| Entry and handler's SQL are one transaction | true |
| `replay` doubles a durable table | true |
| "There is no step": three deciders all write `n1` | **misleading.** That probe decides outside the log. A decision inside a handler runs under the log's lock and in its transaction, and gives n1, n2, n3 (X3). The log then holds inputs, and the state is a stored table: another model, but a working step. |
| `EventJournal` can not be the store: no range, no expected position | **false as a conclusion.** The two facts are right. But `write` runs an effect inside the transaction that commits the entry. An insert of (process, position) there refuses a stale writer, and `entriesById` reads the range (X1). |

The builder marked the last claim "by reading the source", and none of the four probe tests touches it. The builder's
kernel passes C1 to C6 on `EventJournal` (10 seeds). With no table of our own it also works on the in-memory journal,
under `withLock`, for one program at a time (X2). I did not run the IndexedDB one.

**Should Kalfa use it? No.** 2,000 steps took 1,300 ms against 479 on the plain table, and a start 35 ms against 5 (one
run). We would still own a table for positions, and the module is marked unstable. Its gain is sync with other devices,
which Kalfa has not asked for. If it ever does, the door is open. Say "does not pay", not "can not".

## On the product's own Ledger

The builder says the Ledger "fits far better" from reading it. `ledger/` runs it, from the product's source, unchanged.

- **It fits.** The builder's kernel passes C1 to C6 on it (10 seeds). A position is an `expectedRevision`, and a second
  live copy is refused (G1).
- **It already does part of the kernel's job.** A repeated id gets the first answer, and a repeated id with other words
  is refused as `IdReused` (G2). The kernel answers that case with the first step's events. So the Ledger could carry
  the spent ids that fill the snapshot. **Belief:** that needs the input to be an entry of its own, or its id to be the
  commit's id.
- **It starts about seven times slower:** 1,391 ms against 205 at 100,000 commits (one run). Its documentation says a
  page is 2 entries at the default size limit, which would explain it. I did not prove the cause.
- **One commit may hold 2 MB.** A `find` over a few megabytes of notes fails as `TooBig` (G3).
- **Ids have an alphabet.** `#` is refused, and the kernel's connection ids use it.

## A stranger's libraries

`lib/`. A rate limit and an audit trail, on the public surface only.

- **It went well.** The rate limit is 18 lines of code and composes with Notes, Sequence and Undo: 100 saves at once
  give exactly 10, over a restart, and an undo does not hand a token back (L1). Its error is typed in the program with no work. The
  audit wraps every step from outside, since a step is plain data, and it sees undone steps too (L2).
- **What I had to reach around:** the time of a commit is not known inside its step, so the library keeps its own (F6).
  I had to know of Undo to mark the fold `whole`. A fold can not take the current time, so the trimming is in the step.
- **What is missing:** a commit does not say which step made it or who asked. A library's events must be told to Undo:
  the audit around Notes as built turns every question into a step to undo (L3). A refused input leaves no trace, so an
  audit can not show what was denied (L4).

## Other findings

`breaks/process.test.ts`:

- **P3.** A copy that lost its place gets `Stale` for ever and never reads again, but `query` still answers from old state.
- **P4.** Every SQL failure is told as `Stale`. A dropped table reads as "another writer got there first". Shallow bug.
- **P5.** One message the receiver refuses blocks its connection for good. The model has no place to put it.
- **P6.** `send` decodes an input that is already decoded, so an input with `NumberFromString` can never be sent. Shallow
  bug.
- **P7.** A step that sends to its own process waits for ever, with no error.

The four patterns of the first round:

1. **Same name, shared state: yes,** for events, `Sequence` and `Undo`. Not for fold names, until there is a snapshot.
2. **Old code drops what it does not know at its next write: no.** It reads without complaint, but the log keeps all.
   Of the four this is the one the model really solves.
3. **Undo against what only counts up: yes** (U1). The sequence escapes because its author marked it `whole`.
4. **Outside work repeated: yes.** `gather` is asked again after a kill, and twice for two copies of one input at once.

## Reading it as a newcomer

What confused me most:

1. **`emit` is two things.** It says something to the world and it sets state. `Took` is only state, `Found` is only an
   answer, `Saved` is both. The code does not show which, and Undo has to be told.
2. **`whole`.** The name does not say "undo does not reach this". A library author learns it only by breaking.
3. **`.on(...)` looks like a list of cases** and is a stack of passes over the commit (F1).

The mistake I did make: my first snapshot was right in the life that wrote the undo and wrong in the next one, because an
undo can reach behind it. The drawn runs found it. A real snapshot in Kalfa will meet the same trap.

## The verdict

**Keep: one step is one conditional append,** holding the input's id, the events and nothing else, with a connection's
message id made from the log position. It is small, it survived everything I did to it, and it runs on the Ledger that
Kalfa already has. I am very sure of this.

**Do not keep: state that exists only as a fold of the whole log.** It is the source of most silent errors here, it needs
a snapshot at sizes a real process will reach, and the snapshot brings back the stored shape. I am fairly sure: a team
that writes careful folds and keeps logs short could live with it.

If folds are kept anyway, four changes come first: apply events in the order said (F1b), have a program declare the events
it knows (E7), snapshot from the start with a schema for each state, and keep the spent ids in the store.

## What this can not tell us

- How often an author would write these folds. The counterexamples show what is possible and silent, not how likely it is.
  U7, E4 and U6 are the most made up. F1, U1, U3, E1, E3 and the size of `keep` are what I expect in real use.
- Anything on Cloudflare, over a network, or on a disk that tears a write or loses power. `SIGKILL` keeps what the system
  had already taken.
- Whether an indexed or persistent list type would make Notes' fold fast enough. I did not try one.
- Real load over months. The logs were written by a script in the kernel's format, and the timings are one box.
- Whether the snapshot is right with several live copies. I tested it with one writer.
- The types in `ledger/` are not checked by `tsc`, since that folder reads product source with another setup.
