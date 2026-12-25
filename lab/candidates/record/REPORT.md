# Report: the candidate "record"

## Verdict

**Done, and final.** Every part of the mission is built, run and pushed. A fresh checker can start here.

**Latest**

- The independent second opinion ([`lab/redteam/record`](https://github.com/kamp-us/tea-fabrika/tree/claude/lab-s-record/lab/redteam/record), on `claude/lab-s-record`) called the step sound and left 18 breaks standing, five of them to close
  before real data. **All five are closed, and ten more. `S1`, `S2` and `C6` stay open, `S2` in part.** See **The second opinion**.
- New for an author: `migrate` replaces `version`, so data with a new meaning is changed and not misread.
- **No list of states is needed.** Parts made in construction run on this kernel with nothing in it changed (`readings/Construction.ts`). See the splits.
- Before that, a fresh attacker found 33 failing tests, 23 of them silent. All are closed, and stay in [`attack/`](./attack/). See **The attack**.
- **These last fixes have had no attacker of their own.** Each round so far found faults in the one before.

**This is the model I would recommend, for the parts it covers: one input is one step, and one step is one kept record.**
Kalfa owns the step and what follows from it. Effect does the rest. All five problems that no prototype had solved are
closed by a check that a test turns red without. One of them, outside work inside a step, is closed for everything that
waits and stays open for a side effect that is over at once.

It is not free. The kernel is 1,438 code lines, against 782 for the other candidate, and journals only grow.

- Start with [`README.md`](./README.md), then [`programs/Notes.ts`](./programs/Notes.ts), [`Watch.ts`](./programs/Watch.ts) and [`Brief.ts`](./programs/Brief.ts).
- Everything below was run on one machine with 4 cores, unless it says **read** or **belief**.

### The findings that matter most

1. **"A step never waits" is the one rule that closes the most holes** (`state/Journal.ts`, `runNow`). The kernel runs a
   handler with Effect's own `runSyncExit`. So a promise, a sleep, a taken lock, a call to another process and a stuck
   fiber are refused by name, at once. Then there is nothing to interrupt inside a step, no slow step, no step that
   deadlocks on itself, and no need for `Effect.tx`. The handler stays an ordinary Effect with `yield*`.
2. **Undo, outbox, audit, crash recovery and two live copies all come from one thing**: the record holds what the step
   changed, as data, and the store refuses a place that is taken. `lib/Undo.ts` is 97 lines, `lib/Audit.ts` is 28, and neither has
   a hook in the kernel.
3. **Old code is stopped without a version number.** At the start every saved value is decoded strictly, and every saved
   name must be listed, renamed or retired. The author has nothing to remember, but for a new meaning in the same shape (`test/evolution.test.ts`).
4. **A rename has to be a fact of the journal, not of the code.** I had it wrong at first: a record written under a new name
   could be read only by code that still knew the old one. A test found it. Now the record says it.
5. **The price of a value as state is real for lists.** 10,000 notes in one list cost 22 to 30 ms a save. A state for each note costs under 0.3 ms
   (`bench/results.txt`). The README says so, and nothing warns an author who does it.

### What surprised me

- How much `runSync` buys. I expected to need a lint rule or a marker type for "nothing waits in here".
- That pending commands and connection positions need no machinery: they are two ordinary states marked "only moves forward".
- How much was still wrong when all my own tests were green. I had ported every counterexample I found, and an attacker who read the code still
  needed less than eight minutes for 33 more. Nearly all were in renames, keys, unions and undo over an upgrade. None of them tore a step.
- How natural the most stubborn fault was. "Save, then ask a slow service for a title" is the first thing anyone writes, and after it neither change could be
  undone. My drawn histories never drew it, since none had a late answer. They do now.
- My own mutation script lied to me twice. First every copy failed to load, then one slow test timed out under load, and each time all guards looked
  tested. It now runs an unchanged copy first, which must be green, and leaves slow tests out.
- My fix for one attack made a save to a long list three times slower. Only the benchmark saw it.

### What I could not do

- Clean up old records. Undo, deduplication, connections and the audit trail each need them for another length of time.
- Close the window between the world acting and Kalfa hearing of it. I give the work a stable id, and no more is possible.
- Test a power cut, more than one machine, or a real person or agent writing many programs. A few fresh agents wrote a handful of small programs and libraries.

## After a restart, what decides that an input was kept?

**The record, and nothing else.** One row of `kalfa_record` holds the input's id, the changes, the events and the requests. The snapshot is a copy: it is
used only if the record it was made from stands in its place, and the journal's birth mark fits. Until commit `951687485` this was not so. The study on
`claude/lab-x-authority` put the records back to an earlier copy and left the snapshot, and the program came up as neither. The test is
`step`: "the records alone decide". A snapshot also holds the history that undo reads. What is left: a snapshot whose own values were changed by hand is believed.

## What today's product has, and this

`lab/contenders/today/REPORT.md`, section 7, names three things that no prototype had.

| Today's product | Here |
| --- | --- |
| An accepted input is safe without its sender | **Given up, on purpose.** There is no inbox: an input that no step has kept is the sender's to send again. In exchange nothing is accepted before it is done: `send` answers when the step is kept, and a step does not wait. What it set off is kept with it and goes on without the sender (`real/kill`). A page that closes in between has lost its message |
| The host can refuse a whole step, and the program cannot catch it | **Yes.** `Process.make(impl, { permit })` is asked after the program's code is over and before the append. A start step is asked about too. An input is `Denied`. An answer is held until it is allowed (`commands`, "the host refuses a whole step") |
| The newest open owns the journal, at every write | **Half.** A stale copy cannot write, and does not answer or refuse from old state. It is not ended: it reads on, and both copies do outside work |
| A process's life is on record: parents, restarts, monitors | **No.** I did not build it. `claude/lab-k-tree` tries it as libraries |

## Who owns what

| Effect owns | Used for |
| --- | --- |
| `Effect`, `Exit`, `Cause`, `runSyncExitWith` | The body of a step, and the proof that it does not wait |
| `Schema`, `toCodecJson`, `onExcessProperty`, decoding defaults | Every saved shape, its evolution, and seeing what would be dropped |
| `JsonPatch` | What a step changed, and the way back |
| `Context`, `R` | Host needs of a command. The two marker requirements for reading and writing a state |
| `Stream`, `Schedule`, `Scope`, `Semaphore`, `Clock`, `TestClock` | Following a journal, trying again, lifetimes, one writer, time |
| `effect/sql` | The store on SQLite. The only unstable module, and only this one file needs it |

| Kalfa owns | Lines | Why it could not be handed over |
| --- | ---: | --- |
| The step: a draft, one append, then memory | about 200 | `Effect.tx` reruns the body with its side effects, has no part that can fail alone, and gives nothing for saved data (second opinion on tx, and `lab/upstream/tx-semantics`). `Ref` is not durable. `EventJournal` could be the store, but not the step |
| The check at the start: names, shapes, versions, renames | about 180 | No upstream module compares saved data with code. The closest, `effect/ui`, replaces a value that does not fit by a fresh one in silence (report on `claude/lab-k-component`) |
| `State`, `State.family` | 106 | `Context.Reference` has a key and a default, and no schema and no place to save. Its shape is copied |
| `Store` | 41, and 43 for SQL | `KeyValueStore` has no "write only if absent". Without that, two copies lose data in silence |
| `Program`, `implement` | 156 | `Entity` and `RpcGroup` declare inputs with no events, and bring a mailbox and a cluster. `effect/ui`'s `Component` is the closest and is experimental |
| `Process` | 329 | A cluster entity freezes the whole file on one waiting step, and turns an input into a stored failure when code changes (second opinion on cluster) |
| `Command` | 97 | `effect/ui`'s `Command` keeps nothing over a restart. `Activity` is the right idea, and needs the workflow engine's rules of replay |
| `Connection` | 76 | Nothing upstream delivers a saved event once to another saved receiver, without its own storage beside ours |

## What I chose where builders split

| Split | Chosen | Why | What would flip it |
| --- | --- | --- | --- |
| Slow host: inside the step, or outside | Outside, always | Inside, one slow host stops the process, an interrupt falls between two effects, and a repeat repeats the work | A real program where one call as request and answer reads much worse than a wait, many times over |
| Old answer after new state | One request of a command at a time, in order | Three of three prototypes with work outside told old news as new | Programs that mostly want `concurrent` |
| State: a value, a fold, rows | A value, with a family for many | Six of eight builders. A fold rewrites the past when its code changes. Rows end the types | Lists of thousands turn out to be normal. Then rows for that one kind of state |
| Undo: wrap, or read finished steps | Read the steps | No order of wrapping, no second copy of values, and it sees every library. 1.4 MB for 1,000 saves, where wrappers wrote 77 MB for 150 (tx) and 975 MB for 400 (service) | History must be dropped early |
| Say an event in the middle, or return it | Return | A forgotten return does not compile, a forgotten `say` does. `readings/Saying.ts` gives the other reading in a dozen lines | Libraries that must say something from deep in a call |
| Declaration and handlers | Two pieces | A listener or page can import the first without the second. `include` can check an input clash | Small programs feel heavy with it. Both can stand in one file |
| States: listed in `uses`, or found when touched | Listed, and in the types | It is what finds a clash, a rename and dropped data before the first step. An unlisted one does not compile | **The construction form is as safe at the start, and I built it on this kernel** (`readings/Construction.ts`, 16 lines, and Notes in it says the same in 30 drawn runs). It has nothing to keep in step, and gives up the types: a state from outside dies at its first use, and a page cannot read a state. If authors find that lighter, take it. The kernel does not care |
| Undo and counters: program, or the state's owner | The owner says `ForwardOnly` | Three workers reached this apart | A default that is wrong more often than right: see the critic |
| An input: stored before its step, or with it | With it | A step does not wait, so storing first gains a moment and costs a second write. The sender still holds it | A step that may be refused by a full or slow store for long |
| Is a typed failure final for its message id? (four prototypes yes, four no) | From a sender: no. It is as if never sent. **A refusal that must stand is an event**, and that is final. On a wire: kept with the reason, and the wire goes on | The author picks by returning or failing, with no new word (`commands`, "is a typed failure final"). On a wire one bad message must not hold up the rest | A network that delivers twice. Then a sender may be told no, and the late second copy says yes. I know of no cure but to make it an event |
| A second live copy: ended, or allowed | Allowed. The one behind reads on and takes its step again | Safe by the store's answer, with no lease and no clock | Outside work that is dear: both copies do it |
| Where renames live | One list on the program, `renamed: { old: "new" }` | It covers library states and commands too, and reads as one history | A state shared by many programs, each needing the same line |

## The twelve questions and the two laws

Tests are in [`test/`](./test/). `suite` is the lab's shared suite through [`conformance/adapter.ts`](./conformance/adapter.ts).

| | Verdict | Test |
| --- | --- | --- |
| T1 all or nothing | holds. C7, two lists that look the same undo differently, passes too | `step`: "T1: a step that writes two states ...", "a part that fails and is caught ...". suite C1 |
| T2 crash at every point | holds | suite C4, killed before and after each storage call. `real/kill`: real `SIGKILL`s |
| T3 interruption | holds | `step`: "T3: a send that is interrupted before, during or after its append". Inside a step there is no place for one |
| T4 concurrency | holds, also when a copy that is behind refuses, for several live copies too | `step`: "a hundred saves at once", "three live copies on one store". suite C5. `real/kill`: two operating system processes |
| T5 restart in a host call | holds: asked again, under the same id | `commands`: "T5, law 2, C-j". `second`: C1, C2. **The world may act twice if it ignores the id** |
| T6 the same message twice | holds, and one id for two messages is refused | `step`: "a repeat gets the first answer". `identity`: "I-g". suite C3 |
| T7 evolution, (a) to (f) | holds for what I and two attackers tried, and is where both found most | `evolution`: one test or more for each letter. **Open:** the same shape with a new meaning, unless the author adds a `migrate` step |
| T8 identity | holds | `identity`, seven tests |
| T9 undo | holds, alone, in company and beside late answers | `undo`: "T9", "in company", 60 drawn histories. `second`: U1, C3, 40 drawn histories with late answers |
| T10 types | holds | [`types.ts`](./test/types.ts): 23 mistakes that do not compile. [`types.txt`](./test/types.txt): what the compiler says. Four that do compile are at the end of `types.ts` |
| T11 a slow step | cannot be written. Slow work holds up only its own queue | `commands`: "T11" |
| T12 time | holds. An idle look costs two records | `commands`: "T12" twice. `second`: C5 |
| Law 1: a stop at any step is no stop | holds | suite C2. `step`: "the sync test". `undo`: drawn histories |
| Law 2: a repeat never repeats outside work | holds once the answer is kept | `commands`: "T5, law 2, C-j" |

**The shared suite, at the count I stake it on** (`conformance/long.sh 200`, over a real SQLite file): no kill, 200 seeds of 80
operations. A stop after every operation, 200 seeds of 40, with a snapshot every 5 steps. Repeats, 200 seeds of 60. Killed at
storage calls 1 to 4, before and after the call, 50 seeds of 40 each. No parting. At calls 1 to 6 the armed kill fell in 120 of 120
operations. The suite can fail through this adapter: with message ids left off, 4 of 4 seeds part (`conformance/faults.test.ts`).

**Real kills** (`test/real/kill.test.ts`, one run, the counts differ from run to run): 113 `SIGKILL`s over three runs of 400 orders each. Nothing answered was lost, nothing was
doubled, each order was paid in one step, and the listener heard each event once. In 5 cases the bank was asked again, each time under the
same id. Two live processes on one file sent the same 200 messages: 200 steps, and 14 payments were asked for by both.

## The five open problems, closed for real

Each guard was taken out, and the tests run again (`node candidates/record/test/mutants.ts`, four minutes, output in [`mutants.txt`](./test/mutants.txt)).
68 guards, 68 with a test that goes red without it, and a copy with nothing changed is green.

| Problem | Now | Red without it |
| --- | --- | --- |
| 1. Two libraries share a name in silence | Throws when the file loads, before any process | `identity`: "T8, I-a, I-c" |
| 2. Old code drops what it does not know | `Refused`, reason `would-drop`, and names the field. A running old copy is stopped at its next step or query | `evolution`: "T7e", twice |
| 3. Undo and what only moves forward | The state's owner marks it, and Undo reads the mark | `undo`: "T9", "U-a, U-b, U-c" |
| 4. Outside work inside a step | A host service does not compile. Anything that waits is refused. **Still open: a side effect that is over at once** | `step`: "a step never waits" |
| 5. A forgotten rename reads as empty | `Refused`, reason `unknown`, with the line to write | `evolution`: "T7b" |

## The attack

A fresh agent got the README, the source and the promises, and was told to break them. Its 34 tests were 33 red. In my words, worst first:

| What broke | Now |
| --- | --- |
| A snapshot after a rename whose old name was used again gave one state the value of another | The snapshot holds the history, and no record it covers is read again |
| A renamed event was delivered again, with its whole history | A wire keeps its place under all names its event and input had. New: `renamedInputs` |
| A new command, or one listed as retired, took or lost requests kept under that name. A new event was read as an old one. Two events shared a tag | Each throws when the program is made |
| A changed key of a family lost or merged members. A family became a single state and read as empty | A key must read back as itself, else `Refused`. The order of a key's properties means nothing |
| A union of old and new shapes, which my own README advised, dropped fields | Every read tries the strict way first, the same way the check at the start does |
| Undo took back half an input: when its first step was out of the history, or a state was retired | It is then not taken back, or `cannot-undo` with `unknown` |
| Undo put back what the next start refused, so the program could not open again | What is put back passes the same check as at a start, in the version it had |
| `ask` waited for ever when its process was refused or stopped | It fails, or is interrupted |
| Work asked for by another version waited in silence | An error in the log, once for each request |
| A clock that was set back stopped a timer, or held a limit for a year | A wait longer than the interval is over. A limit starts a new window |
| The order of an object's properties differed before and after a restart. A value frozen on top only could be changed from outside | Memory takes each step from the text that was stored |
| A refused start had already changed the disk. A state renamed to a name once used and emptied was refused | Everything is checked before the first step. A place with no value is no value |

**What this says about the model:** the step, the store and the deliveries held. **What stands around saved names is where the danger is.**

## The second opinion

Another session, which had built nothing, wrote its own store, kills and libraries, and attacked commit `e330e907b`. Its codes are used here. Each closed one has a test
in [`test/second.test.ts`](./test/second.test.ts), and a guard in the mutation run. I also ran its own tests on the new code: the breaks listed as closed no longer happen, and all else it had
(its store, torn writes, 30 kills, its libraries, two newcomers' programs) is green.

| | What broke | Now |
| --- | --- | --- |
| `S4` **asked for** | A copy that was behind refused an input from old state | A step that fails asks the store first if it is behind, and is taken again if so |
| `V4`, `V4b` **asked for** | `version: 1` stopped old code, and new code then read 5 euros as 5 cents, in silence. Moving data in `start` did it again at each start | `migrate: [(euros) => euros * 100]`. A value is kept with the version it was written in, and read through the steps after it. So nothing can run twice, and undo goes on over the change |
| `V9b` **asked for** | A receiver renamed an input with no word, and handled every old event again | `Refused` at the start. The same for a sender's event that a wire had used |
| `C1` **asked for** | One request that always died held up its whole queue for good | Between two tries the others go first. `process.requests` shows it, and `process.abandon` ends it |
| `U1` **asked for**, `C3` | An answer that came after a person's change, or after an undo, blocked undo or could not be undone | It is then what happened last, and is taken back by itself, first |
| `S3` | A repeat ran its handler again before the store said no | The id is looked up first |
| `S5` | The host was not asked about a program's first step | It is |
| `S6` | A refused use, caught by the program, was counted | Checked before it is written |
| `V5b` | A union wrote through the first member that fits, and dropped a field | It writes through one that knows every field, as it reads |
| `V10` | A record with a part from a later kernel was read without it | `Refused` |
| `C2` | A kept answer that new code cannot read left its queue stuck, with no word at the start | `Refused` at the start |
| `C5` | An idle timer pushed a person's change out of undo's memory in 2 h 47 min | Steps that only move forward are not in the history |
| `G1` | A removed member stayed in memory and in snapshots for ever | It goes when no step in the history can go back to it. Up to 1,000 steps' worth stay |
| `G2` | A wire with no news read the sender from the start each time | Its place is kept every 1,000 steps. **So its own test still passes at 500** |
| `S1` **open** | A write by a synchronous client, Effect's own SQLite one included, compiles in a handler and outlives a step that fails | See **Kept open** 1 |
| `S2` **half open** | Work started with `forkDetach` runs though its step failed | A repeat no longer starts it. A step that fails does |
| `C6` **open** | An idle poll is a request and an answer: two records, 1.1 KB, 3.6 GB a year at 10 seconds | It would take a kind of request that is not kept. The README no longer calls it cheap |

Two of its libraries show holes that I leave: a grant is taken back by undo unless its author thinks of `ForwardOnly`, and a check on inputs does not see a command's answer. For the
second, `permit` does. It also says that Brief never learns of an archive or an undo by itself. That is how the benchmark's Notes is written: a program that wants it says its list after each change.

**Its verdict:** build on this one, with two things from the other candidate, about 70% sure. The two are a wrapper that sees each whole step, and an undo that takes back one step at a time. I
have half of each: `permit` sees every step whole and may only refuse it, and undo is one step at a time only for an answer that came late. **It would want one more attack that finds little, and so would I.**

## Every counterexample, answered

Codes are those of the red teams' own reports under `lab/redteam/`. "By shape" means that the thing cannot be written here.

### Closed

| From | Counterexample | How | Test |
| --- | --- | --- | --- |
| all | One name, one shared value. Two sequences by copy and paste. Which one works depends on the order of use (ideal I-a to I-c, eventlog P8, sql pattern 1, service, atom T8) | Listed in `uses`, checked when made | `identity` T8 |
| tx, ideal I-d, atom, cluster, workflow | A key joined to a name meets another name: `words/next`, `a/b` with `c` | Two fields, never one string, in memory and in SQL | `identity`, `state/laws.ts` |
| ideal I-e, sql T8 | Two libraries with one input name, the last wins | `Program.include` does not compile, and throws | `identity`, `types` 12 |
| ideal I-f, eventlog E6 | Another program opens this one's journal | Its saved names are unknown: `Refused` | `identity` I-f |
| ideal I-g, sql T6 | One id, two messages: the second is dropped and gets the first one's answer | `IdReused`. The kernel's own ids are never message ids | `identity` I-g |
| service, eventlog E1, E5, atom T7e, sql, workflow, cluster | Old code drops a new field | Strict read at the start and on each foreign record | `evolution` T7e |
| ideal, sql, atom, service | A renamed state starts empty. A forgotten rename | `renamed`, else `Refused` | `evolution` T7b |
| tx finding 1 | A failed first step after a rename loses everything | A rename moves the value before the first step, and is kept with the first record | `evolution` |
| ideal U-g, tx, service, atom, the change study | Undo or redo over a rename loses data or does nothing | History is renamed too, with or without a restart | `evolution` U-g |
| service | An old name taken by a new state is deleted | Refused while the old name is still claimed | `evolution` |
| ideal change 4 | A sequence cannot be renamed. Forgetting gives ids twice | `renamed` covers library states and commands | `evolution` |
| atom T7f, T6, service, ideal C-l | A renamed event kills the stream, a repeat, or a wire | `renamedEvents`. Unsaid, a reader sees one `UnreadableEvent` and the rest | `evolution`, `connections` C-l |
| sql T7, service T7f, workflow, cluster | Work or an input that waits over an upgrade is lost or failed for good | No input waits. A waiting request that no longer fits stops the start | `evolution` |
| atom, cluster | Undo brings back a shape that today's code cannot read | `cannot-undo`, `unreadable`, and nothing is written | `evolution` |
| ideal U-a to U-d, tx, eventlog U1 to U3, L3, sql pattern 3, service, atom | Undo takes back a limiter, an id, a clock, a background step, or stops the timer | `ForwardOnly`. A step with no input behind it is nobody's to undo | `undo`, `commands` |
| ideal U-e, U-f, tx, atom, cluster, workflow | Undo wipes a later write it did not see, or patches the wrong thing | Each write names the place it found. Else `cannot-undo`, `overtaken` | `undo` |
| sql, workflow | Undo takes back half of an input that asked the host | Undo takes back the input with all steps it set off | `undo` |
| service, eventlog U5 | Two Undos in one program undo each other's books | Each has a name, and its books are `ForwardOnly` | `undo` U5 |
| tx, service, atom, cluster, workflow, sql | The order of wrapping decides if undo erases the audit trail | Nothing wraps. The trail is a view | `undo`, `libraries` L2 |
| ideal C-a to C-c, C-k | A lost store answer, or a second copy, makes a wire skip events | The sender's journal is the only source. The bell only wakes | `connections` |
| ideal C-d, C-e, service, workflow, sql | Two wires, or two senders of one program, share a position | A position for each wire and each sender | `connections` |
| ideal C-f, sql | A wiped sender is ignored until it passes its old count | A journal has a birth mark, and the position names it | `connections` C-f |
| ideal C-g to C-i, tx, atom, eventlog P5 | One bad message, a defect or a busy store ends the wire for good or loses the message | A defect is tried again with an error in the log. A refusal is kept with its reason | `connections` |
| ideal C-j, tx | Outside work asked for by a connected message is done again | Every command is kept, whoever asked | `commands` T5 |
| service, eventlog P1, sql | A slow look that ends late tells old news as new. Two copies tell a change twice | One at a time, and the first answer stands | `commands` P1, `real/kill` |
| workflow, cluster, sql, service, atom, eventlog | One failure of the host, or one bad tick, ends the clock for good | The timer is a command and does not depend on the tick | `commands` T12 |
| tx, eventlog F8, ideal I-k, atom | A fiber that a step left behind writes into memory only | The draft is closed: it is told that the step is over | `step` I-k |
| ideal I-l, eventlog F3, F4, service | A value changed in place leaks out of a failed step, or into another process | Saved JSON is frozen, and each read decodes anew | `step` I-l |
| tx, service | A part that fails and is caught keeps its writes. A wrapper's retry keeps the failed tries | `Step.attempt` | `step`, `libraries` |
| atom | A value its schema refuses is skipped, and the step still commits | The step dies, and nothing is kept | `step` |
| ideal, eventlog P7, atom | A handler that sends to its own process waits for ever | Refused as `StepWaited` | `step` P7 |
| sql T3 | A handler that interrupts itself blocks its file | It fails its own input alone | `libraries` |
| sql T5 | An answer whose step dies is lost, though paid for | Kept beside the request, for code that can take it | `commands` |
| tx finding 4, service, atom, cluster, sql | Two copies, or two operating system processes on one file, lose confirmed work | The store refuses the place. The loser reads on | `step`, `real/kill` |
| service P3, eventlog P3 | A stale copy answers from old state | Each query reads on first | `evolution` T7e, `step` |
| ideal finding 5 | An idle poll writes a line each time | No change, no event, no id: no record | `step` F10 |
| tx, atom, ideal | Undo's history is a state that holds the state: files grow with the square or the cube | Undo keeps step numbers. About 630 bytes a save, with 1,000 or 10,000 notes | `bench/results.txt` |
| workflow | A library function that is a step runs once for each input | A step has no names to clash | `libraries` |
| workflow, tx | The code between two steps runs again on a wake or a rerun | A kept step's handler does not run again, not for a repeat either. It is taken again only when the store has moved on | `second` S3, but see **Open** 1 |
| sql, T10 | A library or an ask that is not listed compiles. An ask with no handler for its answer | None of the three compiles | `types` 1, 3, 17 |
| service, T10 | A value the types allow and the schema does not is a defect for the sender | `InvalidInput` | `step` |

### Kept open

| | From | What happens | Why it is open |
| --- | --- | --- | --- |
| 1 | all | A side effect that is over at once, `Effect.sync(() => writeFileSync(...))`, compiles in a handler and is not seen. So does a synchronous database client, a `PubSub`, and work started with `forkDetach`. It stays done when the step fails, and runs again if another copy was first | Nothing in Effect tells such an effect from a pure one. A lint rule could catch the usual calls. An Elm `update` has the same hole, smaller |
| 2 | service, sql, workflow, cluster | A kill after the world acted and before the answer is kept: the work is asked for again | True of any system. The request id is stable, and the outside must use it |
| 3 | service, workflow, today | Two live copies both do the outside work | A lease needs a clock and a wait. The first answer stands |
| 4 | all | The same shape with a new meaning (euros to cents) is not seen | Only the author knows. `migrate` is there for it |
| 5 | here | Undo does not call back a request that still waits. Its answer lands later, as a change of its own, and the next undo takes that back | The world may have acted already, and hiding that is worse (`undo`, "OPEN") |
| 6 | eventlog U7 | A step that nobody can undo, such as a timer's, may have decided on what an undo then takes back | Undo knows writes, not reasons |
| 7 | ideal I-m | `{ ...note, archived: true }` compiles for a `Schema.Class` and dies when saved | Upstream's class check. Loud, and `Schema.Struct` does not have it |
| 8 | workflow | A wire made later hears everything from the start | A choice. A wire that starts now would need an option |
| 9 | atlas | A journal is never cleaned up | See the critic |
| 10 | service | `ForwardOnly` relies on the library's author | Nothing can know it for them |
| 11 | the stranger | An event renamed with no word is found at the start only if a wire used it. Else a reader sees `UnreadableEvent` | Reading every old event at each start would cost too much |
| 12 | the stranger | One undo list for a process, not for a person. A message from a wire is an input too | Nothing here knows people. An `except` or a second Undo can split by state only |
| 13 | the attacker | Work of another version waits until that version is back. It is logged | Dropping it is a person's decision: `process.abandon` |
| 14 | the attacker | A snapshot whose own values were changed by hand is believed | A checksum would find it |
| 15 | second opinion | An id whose first try was refused is not spent. A late second copy from the network may be accepted after the sender was told no | See the split. A refusal that must stand is an event |
| 16 | second opinion | An idle poll writes two records | `C6` above |
| 17 | second opinion on construction, F1 | New code that builds a family's keys another way (`"./src/a"` for `"src/a"`) reads every member as fresh | The old keys are still valid keys. Only the author knows (`third`, "OPEN") |
| 18 | second opinion on construction, U5 | A schema that makes something of anything passes the check, and the next write replaces what was there | The schema says that this is right (`third`, "OPEN") |

**The second opinion on construction** (`claude/lab-s-construction`, still being written when I read it) is about another kernel. I put its cases that could happen here to this one
([`test/third.test.ts`](./test/third.test.ts)). Undo goes past a retired state (U3). New code opened and not used leaves the way back open (U6). A rename can be taken back by a rename (U8). Undo taken out and put
back takes back the latest first (U9). Construction in my reading cannot read a state, take a step or wait (B1 to B6). F1 and U5 are open, in the table above.

### Does not apply

`COMMIT` in a handler, triggers, cascades, migrations and table names (sql T1, T8, T9): there is no SQL in a handler. Folds, their
order and their snapshots (eventlog F1, F2, F5 to F9, S1 to S5): there is no fold. Two durable models side by side, renamed steps and sleeps
(workflow): there is one. Annotations, `MessageRetention`, sharding locks and sleeping entities (cluster). Upstream's file store that
tears a record (tx, atom): not a store here. Derived atoms and hydration (atom).

## Numbers

One machine, Node 22, SQLite on disk in WAL mode. Trust factors of two, not tenths. `bench/bench.ts`, `bench/lines.mjs`.

| Notes with Undo | 1,000 saves | 10,000 saves |
| --- | ---: | ---: |
| Time, a state for each note | 0.47 s | 2.3 s |
| Time, one list | 1.8 s | 146 s |
| Disk | 1.4 MB | 10.6 MB |
| One more save: state for each, one list | 0.3 ms, 3 ms | 0.3 ms, 30 ms |
| One undo: state for each, one list | 2.8 ms, 4 ms | 2.6 ms, 29 ms |
| Start, with a snapshot | 9 ms | 33 ms |
| Start, with the snapshot lost | 17 ms | 134 ms |

A run before the last round of fixes gave 115 s and 22 ms for the long list. I did not find out how much of that is the stricter write (`V5b`) and how much the machine. The snapshot now holds the last 1,000 steps
that can be undone, which is the 0.4 to 0.9 MB more on disk.

Code lines, without comments and blanks: the state library 733, the store on SQL 43, programs and processes 489, commands 97, connections 76, **1,438 in all**.
Undo 97, Every 37, RateLimit 32, Audit 28, Sequence 12. Notes 48, Watch 48, Brief 33 (`bench/lines.txt`). About 200 of them came with the two attacks.

**Names.** Notes, Watch and Brief use 16 names of ours: six of `State`, three of `Program`, two of `Command`, and `make` with one or two more
for each library. To run them takes three more: `Process.make`, `send`, `Connection.make`. A library that looks at steps adds five of `Step`.

## A stranger

A fresh agent got the README and the three programs, and no source. It built [`stranger/`](./stranger/): **Reminders** (a mail at a set time, undo, a restart), its own **Budget**
library (at most five mails a day, not handed back by undo), a version 2 with a renamed state, a new field and a renamed event, and a wire from Notes.

- **Right the first time:** the program, the restart, undo and redo over the upgrade, a mail left open by version 1, old code refused, the library.
- **It found two bugs.** `cannot-undo` named the wrong input. A message sent again after its input got a field with a default was `IdReused`. Both are fixed (`stranger/suspect.test.ts`).
- **It found one bad behavior.** An undo that is refused blocked every older one. It is now passed over.
- **It listed 14 things the README did not say.** Most are there now: what `events()` yields, how undo picks, how to test, what a caught error keeps.
- **Still a cost:** its limit is spent when a mail is asked for, not when it goes out, since `run` is not a step. So ten can go out on one day after a stop. The model makes you
  choose which side of the outside work to count on.
- **Compiler errors:** it found the messages for a renamed state and for old code excellent, and those for a service in a handler or a state that is not in `uses` correct but
  without the cure. TypeScript gives me no place for a hint there.

This is one agent and one small program. It says that the README can be learned from, not that people will like it.

## The strongest case against this model

As its sharpest critic would put it:

1. **You built a small database and called it a library.** 1,438 lines own append, replay, snapshots, patches, renames, a strict
   reader, a command runner, a retry policy and delivery. "ideal" did the core in 523. The Elm candidate does the same questions in
   782, and its state is one plain value. Each guard is reasonable, and the sum is the thing the owner wanted less of.
2. **"A step never waits" moves work to the author.** Watch wants "ask the folder, then tell what changed", which is one sentence. Here it is a
   command with a payload, a success, an error, a runner and two handlers. A flow of three calls becomes three commands and a state that says
   where it is. That is a hand-written state machine, and workflow engines exist because people write those badly.
3. **It leans on a side effect of `runSync`.** Effect does not promise which effects finish at once. A library that adds a yield in a patch release
   would turn a working handler into a `StepWaited`. The error is loud, but it would come in production.
4. **`uses` is a second list to keep.** The types catch what is missing. Nothing catches what is listed and no longer used. `readings/Construction.ts` shows the way out, and its price.
5. **Strict reading makes a rollback impossible after the first write of a new field.** Safe, and at three in the morning it is the wrong
   answer: the old code will not start, and the only way is forward.
6. **Journals only grow, and four features stand on that.** Whoever adds a clean-up must answer for undo, for repeated ids, for the audit
   trail and for wires that are down, all at once. That is the hard part, and this report leaves it out.
7. **The author's one-word choices carry the risk.** `family` or `make` decides between 0.3 ms and 30 ms. `queue` or `concurrent` decides whether
   old news is told as new. `ForwardOnly` decides whether an id is given twice. All have safe defaults but the first.
8. **You are still finding faults at the same rate.** 33 in the first attack, 27 in the second. Each was closed by a rule, and each rule is a place for the next fault. The step is done.
   What surrounds saved names and late answers is not shown to be.

My answer: 1 and 2 are the real cost, and I would pay them, because most of the smaller prototypes of the first round were shown to lose data or messages by the second opinions. 3 can be
pinned by a test, and is (`step`: "a step never waits"). 5 is a choice for the owner. 6 is work to do before a program lives for years. 8 is true: the new faults were smaller and none
tore a step, but only another attack that finds little can answer it.

## Beside the other candidate

`claude/lab-k-component` answers the same questions with one Model and a pure `update`. We agree on more than we differ: work outside the step as a
command, a strict read at the start, a mark for what undo must not touch, one append behind a fence, patches.

- **It is better at** purity (an Effect in `update` does not compile), one value to look at and test, a library that wraps a whole program in
  one line, and size. Its own checker found 25 faults around its step, three of them in its shape.
- **This is better at** a library that a handler calls and that hands back a value (`yield* Sequence.next(ids)`), at state for each key without
  writing the whole, at being used in parts (a script needs `state/` alone), and at standing on stable modules. `effect/ui` is experimental.
- **The question that decides** is which kind of library Kalfa will have more of, and whether authors should write `yield*` or a returned pair. No test
  of mine settles that.

## What this cannot tell us

- Whether people write good programs in it. One agent is one agent.
- How it behaves with real load, a file of gigabytes, a network disk or a power cut. SQLite runs here with its client's defaults.
- Whether `runSync` stays a fair test for "does not wait" over releases of Effect.
- How undo, wires and repeated ids behave once old records are dropped, since nothing drops them.
- What today's product does beyond a step: links, supervision, permission, a program that changes while it runs. I tried none of it here.
- What a third attacker would find. The second found 27 after the first had found 33. **The last 15 fixes have had no attacker of their own.**
- Whether authors would rather list what they use or make it in construction. Both run here, and nobody but me has written the second on this kernel.
- How well `migrate` reads to an author who meets it for the first time.
