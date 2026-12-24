# The bridge: the new author's page on the Ledger the product already ships

Branch `claude/lab-k-ledger`, folder `lab/candidates/ledger/`, 24 December. **Done.** The one page to read first is
[`README.md`](./README.md). Every guarantee, row by row with its test, is in [`GUARANTEES.md`](./GUARANTEES.md).

## Latest

- **It is a change of the layer, not a rewrite.** Notes, Watch, Brief, Sequence and Undo run on `@kalfa/ledger` as it is
  published, with no `@demlik/tea` between. The runner is 784 lines of code. The Ledger needed no change.
- **1,000 saves take 0.76 MB. Today they take 192 MB, about 254 times more.** Opening again takes about 20 ms. Today it takes 8.6 s.
- **But the engine is not to blame for the 192 MB, and this matters for decision 0004.** Today the whole state sits in the
  engine's model and in its `step` command. I kept the engine, moved the states out of its model, and the same 1,000 saves took
  2.7 MB. So the disk alone is no reason to drop the engine.
- **Two guarantees of the 266 were lost with the engine,** both small, and both could be had again without it.
  Another 151 were not built here. They are Kalfa's own code today, not the engine's, and they are the real size of a move.

## Verdict

**What it takes.** A change to the layer below the page: about 14 files in `kalfa/program`, 5 in `kalfa/os`, and saved data that is
wiped or carried over. No program changes for it, because no engine name is exported (law G1.21). The new page is a second
change, apart from this one. Either can go first.

**Does the bridge keep the promises at a hundredth of the disk? Yes, for the promises of a step.** It keeps them under a kill at each
committed write, under real `SIGKILL`s, and with two live copies in two real processes. It does not have the life of a process
(names, parents, monitors, supervisors), the permission fronts or Cloudflare.

**What I would do.** Move the states out of the engine's model first, keeping the engine (route A, section 6). It cures the growth, it is needed on
either road, and it leaves the engine so little to hold that decision 0004 can then be asked as a small question. How sure:
high that it cures the growth (measured), medium that it is the cheaper first step (I sized it and did not build it in the product).

**Decision 0004:** its ban on a second durable model is well supported. Its first sentence, that every state is a tea machine,
is not. Section 7 has it clause by clause.

## 1. What was run

All on one box with 4 cores, Node 22, SQLite, Effect 4.2.1 (what the product pins, not the lab's 4.2.2).

| Check                                                                                                                   | Result                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Shared suite, C1 to C6, 25 seeds of 40 operations (`run-conformance.sh`)                                                | passes                                                                                                                              |
| `test/kills.test.ts`: a kill at committed write 1 to 15 of every operation, and at 16 places between statement 1 and 90 | 32 of 32 pass. Each place was reached. No operation drawn makes a 16th write                                                        |
| `test/` guarantees, libraries, evolution, connections, patch, rows                                                      | 77 of 77 pass                                                                                                                       |
| `real/real.test.ts`: 30 `SIGKILL`s at uneven moments                                                                    | 126 saves confirmed, 126 on file, once each, in order. An earlier run: 132 and 132                                                  |
| `real/real.test.ts`: two live Node processes on one file                                                                | 399 saves confirmed to the two, all there once, no id twice. The older copy heard `TakenOver`, and still told its senders the truth |
| `test/mutants.mjs`: 14 copies of the runner, each with one promise broken                                               | every one is caught. The unbroken copy passes                                                                                       |
| The 77 again on `@kalfa/ledger` 0.2.0 from npm                                                                          | 77 of 77. The suite (6 seeds) and the two real tests passed there too, before the last few tests were written                       |
| `tsc --noEmit`                                                                                                          | clean                                                                                                                               |

Two mutants lived at first: a step written with no expected revision, and a life that writes on after a failed write. The
bridge was right both times, and my tests did not show it. I made the tests stronger.

**The author's page is the reading study's,** byte for byte: three kernel files, all five libraries, all three programs. A test holds
that. One kernel file differs, `kalfa/Step.ts`: a change now holds two small patches in place of the whole value
before and after. No library or program noticed.

## 2. The product's guarantees

From the 266 in `lab/upstream/kalfa-today/`. `guarantees.mjs` writes the full table and stops if a row or a named test is missing.

|                                  |  Rows |                                                                          |
| -------------------------------- | ----: | ------------------------------------------------------------------------ |
| Kept, free from the Ledger       |     8 | one entry for each id, the expected revision, order, the memory provider |
| Kept, with lines the bridge owns |    59 | nearly all of step, recovery, tools, timers, restarts, takeover          |
| Partly                           |     9 | mostly: there is no metadata, and no send inside a step                  |
| Settled another way              |    14 | the last column of the table says how. A person should read these        |
| The page's own matter            |    23 | what compiles. The runner has no part in it, and I did not test it again |
| **Lost with the engine**         | **2** | below                                                                    |
| Not built                        |   151 | below                                                                    |

**The two that the engine gives and the bridge lacks:**

1. **Every record is checked at every open (G3.10).** The bridge checks the first entry, the last one, and those since the newest snapshot. A
   bad entry before that is met only by someone who reads the events. Checking all of them means reading all of them, which is part of
   why today opens slowly.
2. **A step that runs again is marked so (G3.12).** The engine writes the message down before the work starts. The bridge writes one
   entry, after. So nobody can see that a step began and was cut. One more entry for each step would bring it back.

**The 151 not built** are names, pids and parents (33 rows), links and monitors (25), the Cloudflare runner (17), inbox rules that
need the registry (15), the view, MCP and stdio fronts (11), who a step acts for (10), and smaller groups. In the product
their records are Kalfa's own facts, on the Ledger's `processes/` streams and not in the engine's log. But three files read both side
by side (`ledgerPublications.ts`, `ledgerRecovery.ts`, `ledgerLocalRestart.ts`), and that is where a move would hurt. So I believe
these rows survive a change of layer. **I did not prove it.**

**The three hardest, as `contenders/today/REPORT.md` section 7 names them:**

|                                                                            | Bridge                                                                                   | Test                                                                              |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| A host refuses the whole step from inside, and the program cannot catch it | Kept. Also in a region that cannot be interrupted, from a child fiber, and inside a tool | "nothing is kept, no catch or retry in the program sees it"                       |
| The newest open owns the journal, checked at each write, with no clock     | Kept, by the Ledger's expected revision and 26 lines                                     | "a copy frozen in the middle of a step wakes after its replacement did that step" |
| A process's life is on record                                              | **Not built**                                                                            | none                                                                              |

**Better than today, each with a test:**

- A step too big to save is refused, and the process goes on. Today it ends the job for good. States of 6 MB open again whole.
- A fiber that writes after its step is over dies loudly. Today it is told all is well and the write is lost.
- Old code refuses a field it does not know. Today it drops it at the next write, in silence.
- A state that says its old name keeps its value (`renamedFrom`). Today a rename reads empty.
- A message the code cannot read is refused on record, and its sender hears it. Today it costs a life.
- What was said while a receiver was down reaches it when it is back.

**Worse than today, or as bad:**

- **Restarts are counted in memory,** so a message that always kills its step uses up the restarts again at every open. Today the
  count is on record.
- A timer whose step dies waits for the next start of the process.
- As today: a rename that says nothing reads empty, and two libraries with one state name share it if they never meet in one life
  of the process. When they do meet, it is loud, and stays so. Both have a test whose name starts with BREAKS.
- **Nothing is ever trimmed.** The Ledger cannot cut a stream. Old snapshots stay too.

## 3. The cost

One machine, same harness and same short notes, SQLite with no full sync. The last step's time is for one save when that many are there.

| Saves  |                                      |     File | Last step |    Open again | Read all events |
| ------ | ------------------------------------ | -------: | --------: | ------------: | --------------: |
| 100    | today                                |   2.3 MB |    7.5 ms |        150 ms |          134 ms |
|        | bridge                               |  0.07 MB |      2 ms |    8 to 16 ms |      7 to 12 ms |
|        | engine kept, states out of its model |  0.27 MB |           |   28 to 33 ms |                 |
| 1,000  | today                                | 192.4 MB |     27 ms |         8.6 s |          10.9 s |
|        | bridge                               |  0.76 MB | 4 to 5 ms |   19 to 21 ms |     52 to 71 ms |
|        | engine kept, states out of its model |   2.7 MB |           | 139 to 170 ms |                 |
| 2,000  | today                                | 766.2 MB |     65 ms |        39.3 s |          53.2 s |
| 10,000 | today                                |  not run |           |               |                 |
|        | bridge                               |  10.2 MB |     23 ms |         51 ms |          403 ms |
|        | engine kept, states out of its model |  26.9 MB |           |         1.7 s |                 |

With Undo, 20 steps deep:

| Saves  |        |     File | Last step |  Open again |
| ------ | ------ | -------: | --------: | ----------: |
| 100    | today  |  32.2 MB |     51 ms |       1.4 s |
|        | bridge |  0.12 MB |      3 ms |   4 to 7 ms |
| 200    | today  | 141.6 MB |    112 ms |       6.7 s |
| 1,000  | bridge |   1.6 MB | 5 to 8 ms | 13 to 16 ms |
| 10,000 | bridge |  19.1 MB |     60 ms |      139 ms |

- **Today at 10,000 was not run.** The file grows with the square of the saves, so it would be near 19 GB. Its own report says a job
  ends for good at about 550 notes with Undo, so that row cannot exist at 1,000.
- **The bridge's step is not flat.** It grows with the size of the state a step touches: 2 ms at 100 notes, 23 ms at 10,000. The time goes to reading,
  writing and comparing the whole list through its schema. The disk is flat, the processor is not. A state for each note
  (a family) would be flat, and the page has a way to write that (`libraries.test.ts`, "a state for each key").
- With a full sync on every commit, 1,000 saves take 5.1 s in place of about 3 s, and the last step 6 ms.
- The third row is a measuring stick, not a product (`bench/tea-light.ts`). It has no snapshots, no schema work and no recovery test. Do not compare its speed.

**Where the 192 MB comes from** (`bench/today-rows.ts`). One save next to 100 notes, a list of 7.2 KB, writes the whole list five times:

| Row in today's journal     | Characters | Copies of the list | Who puts it there                                                                        |
| -------------------------- | ---------: | -----------------: | ---------------------------------------------------------------------------------------- |
| the message                |        312 |                  0 |                                                                                          |
| `applied`, for the message |     14,783 |                  2 | the engine saves its model. Kalfa puts `states` in the `step` command (`machine.ts:243`) |
| the answer, `step_ok`      |     14,919 |                  2 | the command again, and the step's whole new value                                        |
| `applied`, for the answer  |      7,453 |                  1 | the engine saves its model                                                               |
| `confirmed`                |        134 |                  0 |                                                                                          |

The engine saves the model it is given. Kalfa gives it everything. That is a choice in `machine.ts`, and can be changed there.

## 4. What the engine does for Kalfa today, and what the bridge did about it

Paths are under `kalfa/program/src/internal/`. `machine.ts` is one fixed machine for every program. Its one real command runs the author's step.

| What the engine does                                              | Where                              | On the bridge                                                                                                                                      |
| ----------------------------------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Writes the message down before any work                           | `machine.ts:280`, `process.ts:700` | **Not needed.** The message is in the inbox stream before the process sees it. Today it is written twice, there and in the journal                 |
| Remembers work that is owed, and runs only that after a cut       | `machine.ts:243`, `journal.ts:125` | **Written again, smaller.** Each step entry holds the place in the inbox it answers. An open goes on from there                                    |
| Writes the answer, then the new model, then that it is confirmed  | `machine.ts:328`                   | **Not needed.** One entry holds the answer, the changes and the place. The gaps between those writes are gone, and with them the rule for each gap |
| Lets a write land only where the log last ended                   | `owned.ts:203`, `journal.ts:184`   | **Free.** The Ledger's expected revision does it. 26 lines say what a refusal means                                                                |
| Keeps checkpoints of the model in the log                         | `ledger.ts:76`                     | **Written again.** 17 lines to take a snapshot, 40 to read states back                                                                             |
| Takes one message at a time, and folds it                         | `process.ts:500`                   | **Written again.** One lock and one stream                                                                                                         |
| Keeps a tool's answer in the middle of a step                     | `machine.ts:282`                   | **Written again.** 59 lines. Known by what was asked, not by its number                                                                            |
| Keeps outside work open across steps, and asks again after a stop | `machine.ts:294`, `process.ts:276` | **Written again as an ordinary library,** `lib/Later.ts`, 52 lines. The kernel knows nothing of it                                                 |
| Checks the whole log when it opens                                | `ledgerPublications.ts:145`        | **Lost,** as section 2 says                                                                                                                        |
| Provides a log in memory                                          | `journal.ts:421`                   | **Free.** The Ledger has one                                                                                                                       |

What the engine does **not** do for Kalfa: named states, the step's draft, events, refusals, timers, restarts, the count of opens. Those
are Kalfa's, built as fields of that one model.

**The glue is the strongest case against the engine that I found.** The Ledger and the engine are each a durable log with its own
numbers, its own fence and its own idea of the end. Three files join them: `journal.ts`, `owned.ts` and `ledger.ts`, 757 lines of code. They
wrap every store call, find a private symbol of the engine by its description (`journal.ts:200`), and keep "the Ledger positions
alongside tea's sequence numbers" (`ledgerPublications.ts:145`). The bridge's whole store is 239 lines. It does less: it has no
settings check, no spans, and does not reopen its own open for a host that sleeps.

**The lines the bridge owns** (`node lines.mjs`, no blanks or comments): 784, plus 315 for the page and 52 for `Later`.

|                                                                   | Lines |
| ----------------------------------------------------------------- | ----: |
| One message, one entry, one answer                                |   109 |
| Small changes: make, apply, turn around                           |    86 |
| Run a step on a draft, in a fiber a host can end                  |    76 |
| The process's face, options and imports                           |    62 |
| Keep a tool's answer                                              |    59 |
| Connections                                                       |    51 |
| What an entry may hold, and errors                                |    48 |
| Read the states back                                              |    40 |
| Read a state, and refuse two under one name                       |    32 |
| Take the process over. Lives and restarts, each                   |    30 |
| Find the end of a stream, and follow it                           |    27 |
| Append one step or hear of a newer copy. Build the handlers, each |    26 |
| Tell events                                                       |    22 |
| Tell how a message ended                                          |    20 |
| Take a snapshot                                                   |    17 |
| Steps of background work                                          |    14 |
| Take a message in                                                 |     9 |

## 5. What the Ledger lacks

None of these stopped the bridge. I made none of them. Each is the smallest addition I can see.

| Lack                                                  | What the bridge does                                                                | Smallest addition                                                                                             |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `RemoteLedger` cannot say where a stream ends         | It appends with a revision that can never match, and reads the end from the refusal | `head(stream)` on `RemoteLedger`. `Ledger` has it inside a transaction already. **The one I would add first** |
| It cannot fetch an entry by its id                    | It searches by halves over the step entries                                         | `get(stream, id)`, the same way                                                                               |
| It cannot read from the end back                      | It asks for the end, then reads that one entry                                      | an order for `read`                                                                                           |
| `wait` hears only appends made through the same layer | It looks again each second. Two programs on one file need it                        | say so in the docs. SQLite has no bell to ring                                                                |
| A client cannot ask how big an entry may be           | It finds out by a refusal, and cuts snapshots at 400,000 characters                 | the limit as a value on the service                                                                           |
| Nothing can be trimmed                                | The file only grows, 0.76 KB for each save                                          | a rule for cutting a stream below a snapshot. This is a design, not a line                                    |

One trap for whoever builds on it: **the id is checked before the expected revision.** A copy that lost the process and then does the same step as the
new one gets the first entry's place back, as if its write had worked. It must check that the place is the one after its own
last entry. A mutant shows what happens if it does not.

## 6. A migration a lead could size

Counted by reading imports and record shapes, not by doing it. "Lines" are lines written or changed, not lines in the file.

**Route A: keep the engine, take the states out of its model.** The page stays, the packages stay.

| Step                                                                 | Files                                                                                                            |      Lines | Ships alone                 | Sure?                                                                                                                                                               |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------: | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1. Take `states` out of the `step` command                          | `machine.ts`, `process.ts`, `ledgerPublications.ts`, which reads them at lines 269 and 662                       |   30 to 60 | yes                         | High on the files. It saves about 40% of the disk, and the growth stays square. Not built: whether the model is always at the same point when a cut step runs again |
| A2. Save small changes, keep states beside the model, take snapshots | the same three, `journal.ts`, `step.ts`, `serviceChange.ts`, `cloudflare/internal/outputs.ts`, and two new files | 400 to 700 | yes, with a new saved shape | Medium on the files, low on the lines. The end is measured: 2.7 KB a save, flat                                                                                     |

**Route B: take the engine out.** It holds all of A2, plus:

| Step                                                                     | Files                                                                                                                                                                                                                         |            Lines | Ships alone                   | Sure?                                                                                |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------: | ----------------------------- | ------------------------------------------------------------------------------------ |
| B1. `head` and `get` on `RemoteLedger`                                   | `kalfa/ledger`: the interface, its shared provider and each transport, with laws                                                                                                                                              |       100 to 250 | **yes, first**                | Medium                                                                               |
| B2. One module that reads a journal's records, used by all who read them | In `kalfa/os/src`, 5 files read the record's shape: `Answer`, `Disconnect`, `Consequences`, `SavedEvents`, `ServiceChange`. 7 more in `kalfa/os` and 1 in `fabrikalfa/app` name the stream, or read its rows whole or its end |       100 to 200 | **yes, and good on any road** | High on the files, medium on the lines                                               |
| B3. The new log, in place of the machine and the glue                    | `machine.ts`, `journal.ts`, `owned.ts`, `ledger.ts` go: 1,497 lines. `Store`, `Patch` and a runner come                                                                                                                       | 700 to 1,200 new | no                            | Medium. The bridge does it in about 600, with fewer duties                           |
| B4. The life of a process on the new log                                 | `process.ts` (933 lines in the file), `tool.ts`, `deferred.ts`, `timers.ts`, `serviceChange.ts`                                                                                                                               |       500 to 900 | no                            | **Low.** It holds service change, replays and refusals that the bridge does not have |
| B5. Those who read the log from outside                                  | `ledgerPublications.ts` (696), `ledgerLocalRestart.ts` (172), `ledgerRecovery.ts` (333), `cloudflare/internal/registered.ts` (533), `outputs.ts` (212)                                                                        |       300 to 600 | no                            | Low to medium                                                                        |
| B6. Tests that hold the old record's shape                               | 36 test files in three packages write or read `step_ok` or `step_err`. They are 21,007 lines long, and most of those lines would not change                                                                                   |        not sized | with B3 to B5                 | High on the count of files only                                                      |

- **Order:** B1 and B2 now, since they are useful even if nothing else happens. Then A1 and A2. Then ask 0004 again. Then B3 to B5 as one change, behind
  the same laws: the 670 law titles are the best thing this move has. `Journal.ts` and `JournalLedger.ts` keep their names.
- **The page is a separate move.** It touches the authors: 38 program files, 5,825 lines, outside the lab. It needs neither route, and neither
  route needs it.
- **Saved data.** The new log cannot read the old one, on either route. Three ways: (1) wipe, which decision 3154 allows until Fabrika's first
  release. Whether it covers others who use the published `@kalfa/program` 0.2.0 is a person's call. (2) Let old jobs end on the old runner and start new ones
  on the new. This keeps the engine installed for a while. (3) When a job owes nothing, let the old code read its states and its place in
  the inbox, and write them as the first snapshot of a new stream. I believe (3) is small, about a file. I tried none of them.
- **Hours.** This bridge took one agent about 35 minutes by the clock, from an existing page and an existing suite, with no review. That says how fast a
  kernel can be had. It says little about B4 and B5, which must keep 670 laws green.

## 7. Decision 0004

| What it says                                                                                                        | What this evidence says                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Every piece of state that moves is a tea machine                                                                    | **Not supported.** Every process is one and the same machine, and it sees no program. The promises of a step hold without it, on the same kills                                                                                      |
| What survives is committed state, which boot installs without replaying anything                                    | **Supported.** The bridge does the same: a snapshot, then saved changes. No author code runs again but the one step that was cut                                                                                                     |
| Outside work is a bounded effect whose answer comes back as a message                                               | **Supported as a pattern.** `Later` does exactly this. It needs a state and a step, not an engine                                                                                                                                    |
| Workflow, replay engines and actor runtimes may not hold our state, since they gave two durable models side by side | **Supported, more than any other line.** The bridge uses none of them. But by this very reason the engine is now in question: decision 0009 made the Ledger the one store, and the engine's log is a second durable log on top of it |

**I would not reopen it for the disk.** The disk can be mended with the engine in place. **I would reopen it for the glue**, 757 lines that
join two logs, five journal writes for a step where one will do, and for whoever has to hold the rules between those five in their head.

**What I would want to know first:**

1. What route A leaves for the engine to do. If it is only "owed, answered, confirmed", the case is nearly made.
2. Whether one hard part of a process's life works on the new log: a step cut right after it started a child, with monitors and a counted
   restart. It is the largest gap here. If it takes more lines than the engine saves, the decision should stand.
3. Whether the bridge's log passes the journal, takeover and recovery laws of `kalfa/program/src/laws/`. I used the lab's suite and my own tests, not those.
4. The Cloudflare runner, where a wake may be cut at any write. One write for a step should help. Nobody has tried.

If it is reopened, 0009 needs a line too: it says the journal is a tea journal and must pass tea's tests.

## 8. What surprised me

- I came to show that the engine costs the disk. It does not. Kalfa's use of it does.
- The Ledger was nearly enough. The two hardest promises, one step for one id and one owner, are its `append` and its expected revision.
- Two bugs of mine came from what a restart forgets. A name clash was forgotten, so the next life shared the value in silence. And a
  write whose answer was lost, followed by another, looked like a takeover. My own tests found both. The shared suite did not.
- The suite found one in my own adapter on its first run: I had declared a state twice, and the clash guard refused it.

## 9. What this cannot tell us

- **Whether the 151 rows would stay as cheap as they are** on the new log. This is the main unknown.
- **Whether the small kernel stays small.** Every prototype in this lab is small partly because of what it leaves out, and so is this one.
- **Cloudflare, a power cut, a torn write.** Nothing here ran on them. Most kills close the database inside one process. The 30 in `real/` are signals.
- **Large or odd states.** The bench is short notes at the end of a list. A program that rewrites a whole value each time gains nothing from patches.
- **How long a file may grow.** Nothing is trimmed, and I measured 10,000 saves, not a year.
- **Timings are one to three runs on a shared box.** Today's 2,000 row, and the bridge's 10,000 rows, ran while other work did. Trust the growth and the sizes, not the digits.
- **Today's bench runs in a host with admissions,** and the bridge has none. Some of the step's time is that. None of the 192 MB is.
- **Whether people like the page.** It is another study's, and I took it as it was.
- **The rows of `GUARANTEES.md` are my reading** of one line each. A row marked kept has a test for what the test's name says, and the product's own law may ask more.
