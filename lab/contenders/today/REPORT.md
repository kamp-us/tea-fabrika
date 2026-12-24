# Today's product on the bench

**Verdict.** On what a step promises, the product is as good as anything the benchmark can ask: it passes the whole
conformance suite and a kill at every committed write, and real `SIGKILL`s. It is behind the prototypes in three places: **what a step
costs to save**, **how a saved shape changes**, and **what a library may see**. The first is the serious one. A job
whose states pass about 1 MB is over for good, and reopening gets slower with the square of what was saved.
None of the three comes from the promises. They come from how the promises are kept, so they could be mended without
giving the promises up (that last sentence is my belief, not a result).

Run on 24 December 2026, Node 22, 4 cores, `@kalfa/program` 0.2.0 from this branch, `@demlik/tea` 0.40.1.
**The product pins Effect 4.2.1, not the lab's 4.2.2.** I measured what ships.

## 1. The suite

`test/conformance.test.ts` with `test/adapter.ts`. 25 seeds, 40 operations each. One storage call is one commit.

|                                  | Result                                               | Failing seeds |
| -------------------------------- | ---------------------------------------------------- | ------------- |
| C1 no kill                       | passes                                               | none          |
| C2 a kill after every operation  | passes                                               | none          |
| C3 one input twice               | passes                                               | none          |
| C4 a kill at storage call 1 to 4 | passes (6 seeds for each call, as the suite sets it) | none          |
| C5 a hundred saves at once       | passes                                               | none          |
| C6 an id is never given twice    | passes (Undo leaves the sequence out)                | none          |

C4 stops at call 4, and one step here makes six writes, so `test/kills.test.ts` goes on: it kills at every
committed write from 1 to 34 and at 24 places between statement 1 and statement 300. All pass, and each place is checked to have
been reached. No operation drawn makes a 40th write. `real/real.test.ts` does it with real processes: **30 `SIGKILL`s at uneven moments,
130 confirmed saves, each there once, in order, no id twice** (one run).

What the adapter had to settle, each one a place where the product chose otherwise or is silent:

- **`@kalfa/program` has no connections.** The product keeps them in `@kalfa/os` (`Connections.ts`, `Routing.ts`,
  `RoutingLedger.ts`, about 2,200 raw lines). I did not run that. `host/app.ts` has a small carrier of its own (`carryAll`)
  with two rules: it reads events from the sender's saved steps, and gives each delivery an id that never changes.
  So the suite's connection results say that the product's core is enough to build one on. They do not test the OS's.
- **"Durably done"** is the saved `step_ok` row. Two more rows follow it. The harness reads new journal rows itself,
  since the public reader (`ProcessLedger.publications`) checks the whole journal at each call. `test/host.test.ts` holds the
  two readers equal.
- **`found` holds whole notes**, with `archived`. The adapter leaves that field out. Search ignores case.
- **`undo` and `redo` say nothing.** The library has no event of its own, because a library cannot declare one (T9).

## 2. The twelve questions

|     | Verdict                      | Test (in `test/`)                                          | In short                                                                                                                                                                                                                                                   |
| --- | ---------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | **holds**                    | `t01-t06`: three "T1" tests                                | A typed error drops both writes and the event, and the process goes on. A defect keeps nothing, and the step runs again. **The catch:** an input that always dies uses up the restarts, then the job is over and later inputs are refused with `NoProcess` |
| T2  | **holds**                    | `conformance` C2 and C4, `kills`, `t01-t06` "T2 the input" | Whole or not at all, said once. An input the inbox took needs no sender: the next copy does it by itself                                                                                                                                                   |
| T3  | **holds**                    | `t01-t06`: "T3", five tests                                | Closed before, between, after the writes and in the host call: nothing is kept, and the next copy does it once. A step that interrupts itself is a defect                                                                                                  |
| T4  | **holds, one break**         | `conformance` C5, `t01-t06` "T4"                           | 100 saves are 100 notes. **Break:** a library's fiber that outlives its step writes into nothing. The write answers well and is lost. `tx` and `atom` have the same hole                                                                                   |
| T5  | **holds**                    | `t01-t06`: "T5"                                            | The host is asked again, and the change is told once. Asking is safe since it only reads. A `Tool` keeps the answer, so a step cut after it does not ask twice                                                                                             |
| T6  | **holds**                    | `conformance` C3, `t01-t06` "T6"                           | One id is one step, after a restart too. One id with another message is an error at the sender                                                                                                                                                             |
| T7  | **mixed**                    | `t07-evolution`, 16 tests                                  | Section 3                                                                                                                                                                                                                                                  |
| T8  | **mixed**                    | `t08-identity`, 7 tests                                    | Section 4                                                                                                                                                                                                                                                  |
| T9  | **holds for listed states**  | `t09-undo`, 8 tests                                        | Section 5                                                                                                                                                                                                                                                  |
| T10 | **holds, with holes**        | `types.ts`, `errors/OUTPUT.md`                             | Outputs cannot write, a service outside `needs` and a missing handler do not compile. **Holes:** two states of one name and one type compile. A step's error type never reaches whoever sent the message                                                   |
| T11 | **one at a time, by design** | `t11-t12-wires`: "T11"                                     | Later inputs are taken into the inbox at once and wait. A deferred tool lets go of the process: the step ends, others run, the answer is a later step, after a restart too, and is taken once                                                              |
| T12 | **holds**                    | `t11-t12-wires`: "T12"                                     | The timer is saved with the step. A round that fell due while the process was down runs once, however many were missed. Rounds drift: the wait counts from the end of the round, since a timer does not repeat                                             |

**Receiver down.** The event stays in its sender's saved step. A carrier that died is followed by the next one
(`t11-t12-wires`: "a message whose carrier died"). A receiver that ended for good refuses the message at the append with
`NoProcess`, so nothing is dropped in silence.

## 3. T7, evolution: better than its reputation, and still behind

The common account is that a changed program needs a new name and a copy step by hand. That is the rule of the example pack.
The library itself does more. "By name" below means: the new code opens the old process under its old name, on a host
that does not name versions.

|                                        | By name                         | What happens                                                                                                                                                                                              |
| -------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) a field with a default             | **holds**                       | `Schema.withDecodingDefaultKey` is the whole change                                                                                                                                                       |
| (a) a required field                   | **loud, and can be taken back** | The first read dies, not the start. The saved value stays. The job is not over: the last death stays owed a restart, so the old code opens it again **and answers the very input the new code choked on** |
| (b) a new state name                   | **breaks**                      | The new name reads empty. Nothing warns, and id 1 is given a second time. By hand, every handler must first ask whether to move the value                                                                 |
| (c) a list to a map                    | **holds**                       | A codec that reads both shapes and writes the new one                                                                                                                                                     |
| (d) a state removed                    | **holds, with a leak**          | The value is written again in every later step, for good. A state has no delete                                                                                                                           |
| (e) old code, a field it does not know | **breaks**                      | The old code drops the field at its next write, in silence                                                                                                                                                |
| (e) old code, another shape            | **loud**                        | It dies at the first read and changes nothing                                                                                                                                                             |
| (f) a new version                      | **mostly breaks**               | Below                                                                                                                                                                                                     |

**(f), on a host that names versions, as the product's does.** New code does not open an old job: the whole open fails.
There is a checked move for a live process (`change`), and it is good where it applies: an optional field moved a running
process to new code with its data. But it is narrower than it looks:

- It is offered only to a process started in the `root` role, a shared service. **An ordinary job such as Notes is never
  offered it** (`registry.ts`, `entry.start.role !== "root"`).
- It refuses both changes that hold by name, the default and the list that becomes a map, because the check wants the same JSON
  back. It refuses a renamed or removed state, since a saved name has no schema then.

**What the hand-made copy costs**, with `notes.fab.ts` and `notes2.fab.ts` exactly as they ship: 19 changed lines, and

- the archived notes are lost, because `found` lists only active ones,
- **an id is given twice**: note 3 was archived, so the copy does not know it, and the next note is 3 again. That is a
  fault in today's own example, not only in the idea,
- the old job goes on. A note saved there after the copy is in the old one only.

**The engine can do what the product cannot.** tea takes a `migrate` function for a saved model, and refuses a model it cannot
read before the first message. `test/elm.test.ts` carries a renamed field and a new shape with one function. Kalfa hands the
engine a plain check instead (`internal/machine.ts`, `logged`). `ideal` shows the way: a state there may say `renamedFrom`. **Belief:** the smallest fix is `formerly: ["old name"]` on
`State.make`, and a move check that compares meaning, not JSON.

## 4. T8, identity

| Case                                                      | Verdict                                                                                                                                                                                                                                    |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One library used twice, each with its own name            | **holds**                                                                                                                                                                                                                                  |
| Declarations or lines in another order                    | **holds**                                                                                                                                                                                                                                  |
| A state used only in a branch or a loop                   | **holds**, no rule to learn                                                                                                                                                                                                                |
| Two libraries, one name, one type                         | **loud and late**: it compiles, runs, and dies when the second one is first touched                                                                                                                                                        |
| The same, but each is used in its own life of the process | **breaks**: they share one value. The check remembers who touched a name first only while the process lives                                                                                                                                |
| Two libraries, one name, two types                        | does not compile                                                                                                                                                                                                                           |
| A state for each key                                      | **cannot be written**: a name must be one literal. With a cast it works once, then the next use of that key dies, since each `State.make` is another declaration. With a cast and a cache by hand it works, and no key can ever be removed |

So Watch keeps all its paths in one state. That is fine at this size, and it is what makes section 6 hurt later.
A library also cannot build a state's name from a parameter, so the caller writes `State.make("notes/ids", Sequence.last)`.

## 5. T9, Undo by a stranger

**It can be written today**, in 63 lines (`libs/undo.ts`), and it holds: two states of two libraries, redo, after a
restart, twice, and a kill at each of its writes. The earlier audit doubted this. The way in is that a read inside a step
sees the step's own writes, so the library reads the listed states before the body and again after it.

Events of an undone step stay said: they are the record of what happened. Whoever heard them keeps what they did. The
sequence is left out on purpose, so an undone note's id is never given to another note.

Where today's surface stops a stranger:

1. **It sees only the states it is handed.** A state nobody listed stays changed, and nothing says so.
2. A state taken off the list while the history holds it ends the process at the next undo.
3. Each handler must be wrapped by hand, and `undo` and `redo` must be declared as inputs by hand. A library cannot bring
   an input or an event.

**The smallest addition**, prototyped in `proposal/changes.ts` (32 lines, over a buffer the product already has):

```ts
Program.changes; // every state this step wrote, whoever declared it, with its value before
Program.restore(change); // writes a saved value back under its name
```

With those two, Undo needs no list and cannot miss a state (`t09-proposal`). They also break something: any library
could then read and write any other library's state. That is a real price, and the owner's call.

## 6. What a step costs: where today is furthest behind

`measure.ts`, short notes saved one after another, one run each:

|                      | 100 saves |    200 |      400 | 200 with Undo (20 kept) |
| -------------------- | --------: | -----: | -------: | ----------------------: |
| File                 |    2.3 MB | 8.4 MB |  31.8 MB |                141.6 MB |
| Open again           |    147 ms | 432 ms | 1,496 ms |                8,029 ms |
| Read all events once |    167 ms | 676 ms | 1,912 ms |                8,890 ms |

A longer run of 1,000 plain saves made 192 MB in 22 seconds.

- **Every step writes every state four times, touched or not** (`limits.test.ts`). The rows show why. A message is six
  commits: the inbox, then the input, the state with the owed step, the answer, the state again, the confirmation. The
  engine saves its one model whole, twice. Kalfa's own `step` command carries all states, twice more.
- **Nothing is ever cut away**, and opening reads it all. `about-programs-as-streams.md` says "a long-lived process starts again
  as fast as a new one". Measured, it does not.
- **A job whose states pass about half an entry is over for good.** It dies of `TooBig`, uses up its restarts and ends.
  Opening it again gives `NoProcess`. Tested with a small limit, where it came at 48% of it. At the default of 2,000,000
  bytes that is about 1 MB: by my arithmetic some 13,000 short notes, or some 550 with Undo (500 with Undo did work, in a file of 934 MB).
  This is a plain host. The OS can hold a job that ran out of restarts, and I did not run it.

For scale, from the prototypes' own reports: `workflow` keeps 200 saves in 410 KB, `ideal` keeps 1,000 in 457 KiB and opens
them in 24 ms. They keep less (section 7), but not a hundred times less. `ideal` made 44 MB too, until its author saved patches
in place of whole values: a sign that the format is at fault and not the model. The Undo column is no worse than its
rivals': the second opinions measured 144 MB for 200 saves in `atom` and 77 MB for 150 in `tx`. Any Undo that saves whole
lists has this.

## 7. Where today is ahead, and what the benchmark never asks

Ahead on the benchmark's own ground:

- **An accepted input is safe without its sender.** In `ideal`, `atom`, `tx` and `eventlog` the sender must send again.
- **A bad deploy can be taken back** with no input lost (section 3).
- **Asking the host once** is one word, `Tool`, and asking without holding the process is another, `Tool.deferred`.

Never asked, and tested here in `beyond.test.ts` and `t07`. The full list of 266 guarantees is on branch
`claude/lab-r4-kalfa-today`. **The three hardest for a prototype to keep:**

1. **A host can refuse a whole step from inside a request the step made, and the program cannot catch it.** The test wraps
   the refused call in a catch and a retry. Neither runs, nothing is kept, and the next input is taken. It is hard because an Effect
   program can catch anything that reaches it, so the kernel must own the step's fiber and end it from outside. Every permission
   in the product stands on this. No prototype report speaks of it.
2. **A process's life is on record.** Its name, id, parent, each life, why it ended, and how many restarts are left. A step cut
   right after it started a child does not start it twice. It is hard because it is wide, not deep: the audit counts 63 of
   its 157 Kalfa-only guarantees here. `sql`, `service`, `eventlog` and `ideal` say they do not have it, and the other four
   reports never mention monitors or supervisors.
3. **The newest open owns the journal, checked at every write, with no clock.** A copy frozen in the middle of a step woke after
   its replacement had done that step. Its save was refused and the journal did not grow by a row. With two real Node processes on
   one file (`real/real.test.ts`), 106 confirmed saves were all there, once each, and the first copy, which had lost the journal, was
   still told the truth about its own saves, since the inbox is shared. The second opinions tried the same on others: **`tx` lost 24
   of 80 confirmed saves, and `atom` writes over an answered step.** It is hard because it belongs to the store: each append must
   name the place it expects, and Effect's key-value store and event journal cannot. **But half of it is within reach.** `eventlog`
   does a conditional append on its own SQLite table and kept two processes right. What it lacks is the other half: the old copy is
   not ended, and goes on answering from old state.

I left out moving a live process to new code, which the audit lists beside these. Section 3 shows it is too narrow today to be
the thing a rival must match.

**One hole in the second.** A watch made before a hard stop of the host never fires. The watched process comes back as another
life, the old one ended with no record, and the watcher is not told (`beyond.test.ts`). Law S3 of
`ProcessLedger.monitors.test.ts` expects this silence. `link-and-monitor.md` says "If the watcher restarts, its monitors
remain", which a reader will take for more than it is.

## 8. What tea contributes

**To the runtime: the log.** What is owed after a crash is asked again by the engine alone (`elm.test.ts`, "a command owed when
the copy died"). With it come recovery and the fenced append.

**To the author: nothing, today.** `internal/machine.ts` is one fixed machine for every program. Its one command, `step`,
runs the author's generator. So Kalfa pays for the Elm shape and its authors never get it. That was a choice (decision 1825:
an author should not have to declare the whole state up front).

What an author would get, shown in `elm/` and `test/elm.test.ts`:

|                                 | Elm shape on tea                                                                                                              | Generator over named states                                                                          |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Testing a step                  | A plain function. 100,000 drawn steps, checked against "a stop is no stop" and "undo is the way back", in about three seconds | A stream over a memory journal: 1,000 steps in 1.6 seconds. The one-step test helper is not exported |
| Undo                            | 35 lines, a function from cells to cells. It **cannot** miss a field                                                          | 63 lines, and misses what is not listed                                                              |
| A saved shape that does not fit | Refused before the first message. One function carries any change, a rename too                                               | Found at the first read. A rename is silent                                                          |
| A step that runs twice          | The decision runs once the answer is in. It cannot run by halves                                                              | The whole handler runs again, so work outside a tool happens twice                                   |

What it costs, in the same files:

- **A library cannot be called.** `yield* ids.next` becomes a field that every cell threads by hand. Sequence stops being a library.
- **One call to the host is two messages**, and what was known before the ask must be put in the model. Watch reads in two places.
- **Events have no home.** The engine has none, so each is a command, told at least once, or a list in the model.
- **It does not answer T11.** The engine folds one message at a time and waits for its commands, so a slow host holds a raw
  machine too. I expected otherwise and the test says no.
- **One model saved whole is half of the cost in section 6.** Named states could be saved one by one. The engine under them
  cannot.

**My reading:** today sits between two designs. It has the engine of the Elm shape, whose price is the whole model in every
record, and the surface of named states, whose price is that no one sees the whole model. It gets the best of neither: no pure
steps, and no small writes. The parts worth keeping are the log's promises, and they do not need the shape: `sql`, `service`,
`eventlog` and `ideal` keep T2 without it.

## 9. Owned lines and concepts

- **Owned lines:** 14,688 in `kalfa/program/src`, of which the audit calls about 5,200 needed. The engine is about 5,150 more
  built lines, and connections live in `@kalfa/os` on top. The prototypes own 147 to 792.
  They are not the same job: see section 7.
- **Lines here,** without comments and blanks: Notes 69, Notes with both libraries 64, Watch 40, complete Watch 54, Brief 66,
  Sequence 15, Undo 63.
- **Concepts an author of these three programs must learn,** 14: `Program.make`, `Program.implement`, `Program.emit`,
  `State.make` with `set` and `update`, `Program.Service`, `Program.Provider`, a contract, `needs`, `args`, `startup`, `actions`,
  `outputs`, `timeout`, `Process.startTimer`. For outside work, `Tool.make` and `Tool.deferred`.
- **Upstream modules:** Schema, Context, Layer, Stream, Schedule. All stable. None of Effect's durable modules.

## 10. What an Effect author would find odd

- A state is an Effect and its own requirement. It reads well, and it means a state "provided" by nobody.
- `outputs: {}`, `startup: { actions: [] }` and `needs: []` in a program that has none of them.
- `Program.gen` and `Program.Schema` instead of Effect's own names, so that a pack imports one package.
- `Program.emit(declaration, "saved", note)`: the program names itself in every line that says something.
- A step's error is in the program's type, then goes to a reporter. The caller cannot read it.
- The compile errors are long. A missing `timeout` handler is named only in the last of three very long lines (`errors/OUTPUT.md`).

## 11. The strongest argument against it, as its critic would write it

You own twenty thousand lines to keep a promise that `sql` keeps in 377. The first thing a user of Notes does, keep taking
notes, makes the file grow with the square of the notes until the program dies and cannot be opened. Your example of an upgrade
gives one id to two notes. Your check on state names forgets at every restart. Your authors write generators because the engine's
own shape was judged too heavy for them, and then pay its price on every save. What is truly yours is ownership of a
journal, refusal, and the life of a process. Those are three small libraries, not a programming model, and you have never tried
to write them that way.

**My answer as its advocate.** The three are the hard part, and no prototype has shown that they stay small once they must hold
together under a kill. The promises were tested here from outside, with thousands of kills, and none broke. The growth is a fault of the
record's format, not of the model.

**My own view.** The critic is right about the cost, and the advocate about the promises. A rival earns the place only when it
adds the three in section 7 and passes the same kills. How sure: high on the measurements, moderate on that judgment.

## 12. What this cannot tell us

- **How the product behaves under `@kalfa/os`.** It holds jobs that ran out of restarts, keeps real connections and names
  versions. I used the library with a small host of my own.
- **Cloudflare**, where the runner and the ledger are other code.
- **A power cut or a torn write.** SQLite ran without a full sync. Most kills here close the database inside one Node process. Only
  the 30 in `real/` are signals.
- **Whether the cost can be mended cheaply.** I believe the two copies in `step` can go, and that a log could be cut at a
  checkpoint. I tried neither.
- **Whether the prototypes would keep the three.** I took that from their reports and from the second opinions on `tx`, `atom` and
  `eventlog` (branches `claude/lab-s-*`), and did not run their code. The other second opinions were not written yet.
- **Timings are one run each**, on a shared box. An earlier run differed by up to a third. Trust the growth, not the digits.
- **Whether people prefer the generator or the Elm shape.** I showed what each gives, and asked no one.
