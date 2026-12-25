# One kernel from the parts we recommend

Branch `claude/lab-k-joined`, folder `lab/candidates/joined/`, 25 December. **This report is final.** Read [`README.md`](./README.md) first, then
[`Notes`](./programs/Notes.ts), [`Watch`](./programs/Watch.ts) and [`Brief`](./programs/Brief.ts).

## Latest

Eight things asked for while this was built, each answered with a test. The last four come from the experiment with agents (`lab/findings/change2/REPORT.md` on the study's main branch):

1. **A refused start leaves the running copy and its saved data as they were.** Seven kinds of refusal, and not one byte differs: `breaks/construction.test.ts`, "A REFUSED START".
2. **Examining a change and accepting it are two acts.** `Process.look` says what an open would do, claims nothing and writes nothing ("A LOOK"). It names an accepted message that the new code
   cannot read. Declined, the old code finishes that message and opens again ("A DECLINED CHANGE"). The strict check of names stays: a saved name that the code lacks refuses the start.
3. **Both forms of a state run on this kernel, with one check behind them.** Made in construction, or declared through its program ([`forms/Owned.ts`](./forms/Owned.ts), about 25 lines, and two small functions
   in `State`). They open each other's data, write the same records, and are refused in the same words (`forms/owned.test.ts`). I do not pick between them here. **"Check the names first, construct after"
   gains nothing on this kernel:** construction can read nothing, wait for nothing and touch no service, so nothing can happen too early.
4. **A library that watches every step has private state in the construction form.** There is no middleware whose layer is built elsewhere. The library is a function called in construction ("M1").
5. **The silent end of a connection is not in this kernel.** After an event got a field, old events are sent again under their old ids in the new shape. Here the id alone decides, so each is there once and the wire
   goes on (`breaks/change2.test.ts`, "W1"). I put the fault in on purpose: the test then fails, and the wire says in the log that it ended.
6. **Every library can be renamed by its program, with no option of the library:** `State.rename("ids", "numbers")`. It moves all that the library keeps, a limit's count and a waiting timer too ("N1"). It replaced the
   option that `Sequence` had.
7. **A refusal names the line to write, and who has to write it.** The kernel now saves which library made each private name. For a library it says `Sequence.make("ids") is not here ... Write yield* State.rename("ids", "numbers")`
   and never the private name. For a library that changed inside, it says that this is for its author ("N3"). No agent has tried the new words yet. The names cost 51 more lines in `Construction`, the largest single addition of the evening.
8. **A test reads any state by name:** `process.saved("texts")`, with nothing on record ("N4").

**Which kernel I started from, and why.** From the Ledger candidate's store and page, with `record`'s way of undo and its rule of the step. The brief asks for the product's own store with one active writer and an
accepted input that is safe without its sender, and `record` keeps its own SQL store and has no inbox. I had begun before `record` had construction and migrations. **I did not compare the finished two part by
part,** so someone who starts from `record` today may need less than I did.

## Verdict

**Yes, this is the model I would recommend. The nine parts fit, and most of them got smaller by meeting.** Notes, Watch and Brief run on the product's own
`@kalfa/ledger`, with Sequence and Undo as ordinary libraries. The shared suite passes (C1 to C7, 25 seeds), so do 33 kill sweeps, 30 real `SIGKILL`s and
two live processes on one file. 1,000 saves take 0.79 MB and open again in 30 ms.

Joining them removed whole pieces: no middleware, no wrapper order, no fibers owned by a process, no kept tool answers, no second way to run outside work.
What is left is **one queue, one kind of record, and one place where code runs at once.**

**What is still wrong with it, worst first:**

1. **A message that always dies stops its process at every open.** Nothing is lost, and nobody can go on until the code is fixed. There is no way to skip one message.
   In one of my own tests I had to delete the row by hand (`breaks/component.test.ts`, "M1, M2").
2. **A step costs time with the size of each value it touches.** One list of notes: 3.9 ms a save at 1,000 notes, 18 ms at 5,000. The disk is cured of the square, the processor is not.
   A `State.family` avoids it, and the three programs do not use one for notes. Nothing warns an author.
3. **Three holes stand open and seven are half closed** (table below). The two that lose data in silence: a schema that recovers from what it cannot read (`U5`),
   and code that builds a family's keys another way (`F1`).
4. **Journals only grow.** Nothing here cleans up an inbox, old steps or old snapshots. A plain ten-second timer writes about 0.63 GB a year.
5. **"A handler touches nothing outside" holds for services by type, not for what is global.** A module-level client or `writeFileSync` in a handler still acts, and the step may then fail.

**How sure:** high on the promises of one step, since the suite, the kills and the checkers' own cases all press there. Medium on the author's page: I wrote the programs,
and one newcomer tried it (see "A stranger"). Low on anything about a year of use, many machines, or Cloudflare.

## Where two parts fought

| The parts                                                                             | What I chose                                                                                                                                                                                                                                                                                                                                                                     | What it cost                                                                                                                                    |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Construction, and "a step never waits"                                                | One rule for both: they run at once, through the same function (`Process.ts`, `atOnce`). Upstream's `runSyncExit` refuses what waits. Upstream's `Supervisor` shows every fiber left behind, a detached one too                                                                                                                                                                  | Construction can only name things. A program cannot fetch its settings while it is made: the host gives them as `args`                          |
| Handlers close over what construction holds, so a host service could slip into a step | Construction cannot hold one. Only a command's `run` can name a host service, and it becomes a requirement of the layer (`test/types.test.ts`, `record` "S1")                                                                                                                                                                                                                    | An author who wants a pure service in a handler, say a price table, must pass it in `args` or import it                                         |
| Is a command made in construction?                                                    | Yes, like a state. So a saved request always finds its code by name, and code that lost a command is refused at the start                                                                                                                                                                                                                                                        | One more name for the author to keep                                                                                                            |
| Is the inbox still needed, when a step is one record?                                 | **Yes, as the one queue.** Inputs, events of others, answers, the first start, a retry and a give-up all go through it. That gives "safe without its sender", a repeat that runs nothing, and answers that wait in line                                                                                                                                                          | Two appends for each message, not one. The inbox is 5 to 10% of the bytes of Notes (`bench/repeat.ts`)                                          |
| The wrapper and Undo                                                                  | **One mechanism:** `Step.after`. A "before" is not needed, since a refused step has done nothing. Every watcher sees the same step, and what one adds the others do not see. So the order they are made in is no rule (`component` "U3", nine pairs of orders)                                                                                                                   | A watcher cannot change what the program did, only refuse it or add to its own forward-only states and events                                   |
| Undo and late answers                                                                 | An answer joins its act when it touches other places than what came since. If not, it stands alone and is taken back first. The process's own work is never taken back                                                                                                                                                                                                           | Undo is the largest library, 97 lines. If the process itself moved items of the same list, an undo is refused though a cleverer one could do it |
| Reply and event                                                                       | **One record holds both.** `replies` are declared beside `events`. A repeat of an id gets the first reply, a typed failure too, and runs nothing                                                                                                                                                                                                                                 | A failure is final for its id. To try again on purpose, send a new id                                                                           |
| Reply between programs (decision 0020)                                                | No new part: a command whose `run` is `other.send(..., { id })`. The request's id is the match, so a stop between question and answer asks again and is answered from the record (`test/together.test.ts`, `examples/Desk.ts`). Two searches at once, a lost reply and a reopen hold here too, as in the fuller comparison on `claude/lab-x-construction`, `examples/7a` to `7e` | The asking program gets its answer as a step and cannot `yield*` it. A caller of `scan` gets `scanned` as an event: there is no deferred reply  |
| Events that say what changed, and a listener that comes late                          | The event says what changed, and the listener asks once for the whole, as above. What it hears while the answer is on its way is put on top (`examples/Shelf.ts`)                                                                                                                                                                                                                | About 12 lines in the listener. This belongs in a library, and I did not write it                                                               |
| Small events, and Undo                                                                | They fight. A handler does not run when its work is undone, so "saved" is never unsaid. The feed must come from the step's changes, with a watcher                                                                                                                                                                                                                               | Notes as the suite wants it does not do this: Brief learns of an undo only when somebody sends `find` with an empty text                        |
| Two copies, and a rename on the way                                                   | An open reads first, checks, and claims with its first write. `Process.look` does the same and writes nothing                                                                                                                                                                                                                                                                    | An open beside a busy copy tries again, and reads only what is new                                                                              |
| A first value that is saved, and going back to old code                               | It is saved by the first step that reads it, not at the open. So a new release that was opened and did nothing does not lock the old one out                                                                                                                                                                                                                                     | A view may show a computed first value (a clock, a random id) that differs from the one saved later                                             |

**Left out, because it did not fit or nobody needed it:** two programs merged in one process, a wait inside a step, outside work "at most once",
who sent a message (a step cannot ask), listing the members of a family, and the life of a process (parents, monitors, supervisors).

## Every counterexample, run here

93 tests in `breaks/`, in 3 seconds. The letter is the checker's own, and starts the name of its test. By letter: **69 closed, 7 half, 5 open (three holes: U5, L3, and F1 with V6 and V7), 2 do not apply.** Nine more letters
are things a checker only showed, and all hold.

### From the experiment with agents (`breaks/change2.test.ts`)

|        | What it was                                             | Now                             |
| ------ | ------------------------------------------------------- | ------------------------------- |
| W1     | A wire dies in silence after an event changed its shape | closed                          |
| N1, N2 | A library that cannot be renamed or retired by its user | closed                          |
| N3     | A refusal that does not name the way out                | closed, not yet tried by agents |
| N4     | A test cannot read a state                              | closed                          |

### Against construction (`breaks/construction.test.ts`)

|        | What it was                                                           | Now                                                                                               |
| ------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| B1, B2 | A value read too early, or two first values                           | closed: nothing can be read in construction                                                       |
| B3     | A renamed timer does its work again                                   | closed: its time is in its request                                                                |
| B4     | Work in the body hangs the start                                      | closed: refused at once                                                                           |
| B5     | A slow copy never gets in                                             | closed                                                                                            |
| B6     | A state made in forked work                                           | closed: construction that leaves a fiber is refused                                               |
| U1     | Undo brings back bytes the code cannot read                           | closed: `cannotUndo`, and the process lives                                                       |
| U2     | A library writes any state by its name                                | **half:** still so through `Step.apply`, but only what the state's schema can read                |
| U3     | After a state is retired, undo stops for good                         | closed: it says so, and goes past it                                                              |
| U4b    | A union with the old shape first drops a field                        | closed: a write is strict first                                                                   |
| U5     | A schema that recovers hides bad data, and the next write replaces it | **open.** I see no cure in the kernel: the schema says that all is well. A lint rule could        |
| U6     | Opening new code locks old code out                                   | **half:** not by an open. After the new state is saved, yes                                       |
| U7     | A flag turned off ends a running process                              | closed for a running one. Its next open is refused until the state is retired                     |
| U8     | A rename has no way back                                              | closed                                                                                            |
| U9     | Undo comes back with an old history                                   | closed                                                                                            |
| U10    | An input that new code cannot read is dropped                         | closed: the start is refused                                                                      |
| F1     | Keys built another way read as fresh                                  | **open.** The kernel cannot tell a new key from a wrong one                                       |
| F2, F3 | Keys that meet; a family retired key by key                           | closed                                                                                            |
| L1, O1 | Two libraries share a private name; two outputs of one name           | closed: `State.within`, and a refusal                                                             |
| L3     | A state made only sometimes is refused                                | **open, on purpose.** Make it always, or retire it on the other side of the flag (a "HOLDS" test) |
| M1     | A middleware cannot make a private state                              | closed: there is no middleware                                                                    |
| M2     | Merged programs make their own handles                                | does not apply: no merge                                                                          |

### Against `record` (`breaks/record.test.ts`)

|                            | What it was                                          | Now                                                                                                                                           |
| -------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| S1                         | A client that acts at once, called in a handler      | **half:** a service does not compile. A global one gets through                                                                               |
| S2                         | Detached work outlives a refused step                | closed                                                                                                                                        |
| S3                         | A repeat runs the handler again                      | closed                                                                                                                                        |
| S4                         | A stale copy refuses from old state                  | closed                                                                                                                                        |
| S5                         | The first requests escape the host's look            | closed                                                                                                                                        |
| S6                         | A refused use counts when the program catches it     | closed                                                                                                                                        |
| C1                         | One request that dies blocks the queue               | closed: stuck, and others go on                                                                                                               |
| C2                         | A saved answer new code cannot read                  | closed: the start is refused                                                                                                                  |
| C3, U1                     | A late answer blocks undo                            | closed                                                                                                                                        |
| C4                         | Half an act at the edge of undo's memory             | closed. **This run found my own Undo at fault,** see below                                                                                    |
| C5                         | A timer eats undo's memory                           | closed                                                                                                                                        |
| C6                         | An idle poll writes for ever                         | **half:** `Every.look` writes nothing. `Every.make` writes two entries a tick, 201 bytes of body                                              |
| V1, V2, V3                 | Renames, snapshots and undo                          | closed                                                                                                                                        |
| V4, V4b                    | A migration that runs twice, or on the wrong version | closed: once, in the claim                                                                                                                    |
| V5, V5b                    | A union read or written through the wrong member     | closed (as U4b above)                                                                                                                         |
| V6, V7                     | A key's parts reordered, or one more                 | **open,** the same hole as F1                                                                                                                 |
| V8                         | A retry over an upgrade                              | closed                                                                                                                                        |
| V9, V9b                    | A renamed event or input on a wire                   | closed: the wire has a name of its own                                                                                                        |
| V10                        | A record of a later kernel is half read              | closed: refused                                                                                                                               |
| G1, G2                     | Removed members stay; a silent wire reads all        | closed                                                                                                                                        |
| K1 to K4, B1 to B3, R1, R2 | What the checker only showed                         | all hold. B2 stands as told above: Brief is refreshed by its caller. A program that feeds from its steps needs none (`test/together.test.ts`) |

### Against `component` (`breaks/component.test.ts`)

|              | What it was                                            | Now                                                                                                                 |
| ------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| U1           | A rename of a Model's field and any wrapper            | does not apply: no one Model, no wrapper                                                                            |
| U2, U2c      | One undo leaves "asking"; undo of what a timer did     | closed                                                                                                              |
| U2b          | Undo while the answer is on its way                    | **half:** the work is not called off. Its answer lands, and can be undone by itself                                 |
| U3           | 144 of 576 wrapping orders break undo                  | closed: no order                                                                                                    |
| U4           | An upgrade turns the list, and undo finds another note | closed: changes are kept and taken back in saved form. As a migration, refused                                      |
| L2, L3       | A budget refuses, and the payment goes out             | closed                                                                                                              |
| L4           | Sequence forgotten, one id twice                       | closed: the library says it, not the author                                                                         |
| C2, C9, size | A waiting command holds a closure and the whole Model  | closed: 100 of them beside a 2.5 MB file add 0.02 MB                                                                |
| C3           | A command dies and nobody is told                      | **half:** the host sees it, the program does not                                                                    |
| C4           | Two copies both pay                                    | **half:** the old copy's work is ended as soon as it knows. Work already on its way is done twice, **under one id** |
| C5, C5b      | The wrong copy wins; a view of old state               | closed                                                                                                              |
| C6, C7       | A refused answer is lost; a sender takes a kernel's id | closed                                                                                                              |
| M1, M2       | A change in place                                      | closed: it throws                                                                                                   |
| E1 to E5     | Retries, renames and removed fields                    | closed. E5: a field that is gone from the schema is refused at the open                                             |
| T1           | A clock a year ahead                                   | closed                                                                                                              |

**What the port found in my own kernel,** all mended, each with its test:

- **Undo dropped a person's act** when an answer to a forgotten act came in at the edge of its memory (`record` "C4").
- **Undo could hit another item.** The process's own work had moved the list, and the check "the value there looks right" is not enough for a list. Now it is refused.
- **An idle copy did not know it was replaced,** so its outside work went on beside the new copy's (`component` "C4"). It asks now, each `recheck`.
- **A connection with a space in its name died without a word,** since such an id is not legal in the Ledger. Such names are now refused, and a wire that ends says so.

## Sizes and times

One machine, 4 cores, SQLite with `synchronous = OFF`, one run each. `bench/measure.ts`. The Ledger rows are its own report's, and in brackets what its bench gave on this machine.

| 1,000 saves                              |           File | One save |       Open again |
| ---------------------------------------- | -------------: | -------: | ---------------: |
| Today's product                          |         192 MB |          |            8.6 s |
| Ledger candidate, plain                  | 0.76 MB (0.76) | (4.7 ms) | about 20 ms (19) |
| **Here, plain**                          |    **0.79 MB** |   3.9 ms |            30 ms |
| Ledger candidate, with Sequence and Undo |        1.59 MB |          |      13 to 17 ms |
| **Here, with Sequence and Undo**         |    **1.68 MB** |   4.9 ms |            15 ms |
| Here, the same, `synchronous = FULL`     |        1.68 MB |   7.2 ms |            13 ms |

- **More saves in one list.** 3,000: 2.9 MB, 15.8 ms a save, where the Ledger candidate takes 7.5 ms. 5,000: 4.8 MB, 18 ms, open again in 88 ms. So the file grows in a line, and
  the time of a step with the list. Mine is the slower one at that size. A profile puts the time in reading, writing and comparing the whole value, with no single cause.
- **A repeat of a message** costs about 4 ms, with 3,000 messages before it or none (`bench/repeat.ts`).
- **A listener.** 200 books, a follower that comes after 100, asks for the whole once and then hears changes: 0.34 MB for everything (`bench/follow.ts`). 1,000 books: 2.2 MB. The Ledger
  candidate with the whole list in each event, and two listeners: 4.8 MB for 200. The programs differ, so read it as "small", not as a ratio.

## What Kalfa owns, and what Effect owns

Lines of code, with no blanks or comments.

|                                                                                                                                        | Lines |
| -------------------------------------------------------------------------------------------------------------------------------------- | ----: |
| The kernel, `kalfa/`                                                                                                                   | 1,523 |
| of it: `Process` 537, `Store` 227, `Construction` 233, `Program` 137, `State` 94, `Patch` 89, `Connection` 74, `Command` 70, `Step` 55 |       |
| Libraries, `lib/`: Undo 97, Every 53, RateLimit 24, Sequence 9, Audit 12, Permission 7                                                 |   202 |
| Notes 57, Watch 49, Brief 30                                                                                                           |   136 |

`record` counts 1,438 at its latest, and the Ledger candidate 1,108 with its page. So the join is the largest of the three, and it stands on the Ledger where `record` has a store of its own.

**Names an author must learn: 13 for the three programs,** and 21 in all.

- `Program`: **make, toLayer, of, emit, view, args.**
- `State`: **make, family, get, set, update,** and updateAndGet, modify, remove, migration, rename, retire, within, library.
- `Command`: **make, request.**
- A library author adds `Step.after`, `StepRefused`, `apply`, `invert`, `apart`, `place`, `CannotApply`. Only Undo needs the last five.
- A host adds `Process.make`, `Process.look`, `Connection.make`, and ten members of a running process.

**Effect owns** effects, layers, services and typed requirements; schemas, their saved form and strict reading; the patch format and applying it; the runner that refuses to wait and the
supervisor that sees fibers; queues of one, retries, streams, the clock and the test clock. **The Ledger owns** the append that is refused at a taken place, ids that are kept once, waiting for news, and size limits.

## What surprised me

- That the inbox had to stay, and that keeping it for everything made the kernel simpler than dropping it.
- That a wrapper needs no "before". I looked for a case and found none.
- That undo is where all the parts meet. Two of the four faults the port found were there, after the shared suite had passed. **The suite is not enough to trust an Undo.**
- That small events and undo do not go together unless the event is made from the change.

## What was run

|                                                                                                                       | Result                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Types, `npx tsc --noEmit -p candidates/joined`                                                                        | clean, with 18 mistakes that must not compile                                                                      |
| `run-conformance.sh`: C1 to C7 with 25 seeds, kills at each commit (12), each statement (15) and around snapshots (6) | 7 and 33 passed, 52 s                                                                                              |
| `breaks/`                                                                                                             | 93 passed, and 4 in `forms/`                                                                                       |
| `test/`: smoke, promises, together, types                                                                             | 9 passed, and 9 in `stranger/`                                                                                     |
| `REAL=1 ... real/`                                                                                                    | 30 `SIGKILL`s: 137 saves confirmed, 137 kept, none twice. Two live copies: 410 saves, none lost, no id given twice |

All of it ran on the kernel as it is pushed.

## A stranger

A fresh agent got the README, the three programs and the Todo example, and was kept out of the kernel, the libraries and the tests. It wrote a library desk with a mail service,
a daily look for late books, a typed failure, and a library of its own that refuses steps ([`stranger/`](./stranger/)). It took about 150 seconds. **It worked, with no look at the kernel:**
types clean, 9 tests passed, and its program was right on the first try.

- **What the README lacked,** now in it: the shape of a step in `Step.after`, a typed failure in code, time in handlers and tests, what `retire` covers. Its guesses on these were right, but for the shape of a change.
- **A fault of mine it found:** when a process stopped, Vitest showed "Cannot convert object to primitive value" and hid the author's own error. It cost it the most time. Mended (`test/promises.test.ts`).
- **A trap it fell into, and saw:** its quota counts from the event `lent`. A redo changes the state and does not say `lent`, so a redo can go past the quota. The kernel shows the change to the watcher,
  and the author looked at the event. This is the same fight as "small events, and Undo" above. I would expect others to do it. The README warns now, and no type stops it.

## What this cannot tell us

- **Whether the page is good for people who did not write it.** One agent is not an owner reading it cold.
- **A power cut, a full disk, several machines, Cloudflare.** The Ledger runs there, and I ran SQLite on one machine only.
- **A year.** I worked out the bytes of a timer and did not run one.
- **Whether each guard has a test that fails without it.** I did not take guards out one by one, as `record` did.
- **What it takes to move the product here.** The Ledger candidate's report sizes that. Nothing here changes its numbers, but for the kernel being over a third larger.
- **A payment taken twice.** With two copies or a kill, `run` may act twice under one id. No kernel can do better alone: the other side must know the id.
