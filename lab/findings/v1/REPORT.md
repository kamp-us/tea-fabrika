# Program v1: the evidence, question by question

**In short, so far.** The author API and the checked Undo make one complete Notes page with no cast. Four things in
it are compromises, and three parts are missing from the kernel. An answer that cannot be saved has one recovery that
keeps the notebook open and loses nothing (`refuse`). An edit named by its place alone takes back another notebook's
edit; a longer name stops that. Three libraries that do not know each other give the same record in any order, and
there are five ways one of them hurts the page or itself.

These are research candidates, not product decisions. Each hypothesis was written in [`LOG.md`](./LOG.md) before its
run. Everything here runs: `node findings/v1/setup.mjs`, then `npx vitest run findings/v1/` and
`npx tsc --noEmit -p findings/v1` from `lab/`. 92 tests pass, 177 with the two folders this one builds on.

| Question                                        | File                                               | Tests                                                 |
| ----------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------- |
| 1. One complete Notes program                   | [`Notes.ts`](./Notes.ts), [`types.ts`](./types.ts) | [`notes.test.ts`](./test/notes.test.ts), 3            |
| 2. An answer that cannot be saved               | [`Flawed.ts`](./Flawed.ts)                         | [`recover.test.ts`](./test/recover.test.ts), 6        |
| 3. The name of a captured edit                  | [`../edits/lib/Scoped.ts`](../edits/lib/Scoped.ts) | [`identity.test.ts`](./test/identity.test.ts), 18     |
| 4. Three libraries                              | [`Shelf.ts`](./Shelf.ts), [`lib/`](./lib/)         | [`shelf.test.ts`](./test/shelf.test.ts), 20           |
| 5. The state a library needs                    | [`state/`](./state/)                               | [`state.test.ts`](./test/state.test.ts), 8            |
| 6. Three programs that are not Notes            | [`programs/`](./programs/)                         | [`programs.test.ts`](./test/programs.test.ts), 13     |
| 7. A rival Program API                          | [`rival/`](./rival/)                               | [`rival.test.ts`](./test/rival.test.ts), 13           |
| 8. The rival's parts in the candidate's shape   | [`candidate2/`](./candidate2/)                     | [`candidate2.test.ts`](./test/candidate2.test.ts), 11 |
| 9. What a step costs as the list grows          | [`cost/`](./cost/)                                 | [`cost.test.ts`](./test/cost.test.ts), 1              |
| 10. A library that must refuse                  | [`candidate2/guards.ts`](./candidate2/guards.ts)   | [`guards.test.ts`](./test/guards.test.ts), 7          |
| 11. What the workers found                      | [`w-*/`](#11-what-the-workers-found)               | each folder's own                                     |
| 12. A matched study, and three futures          | [`study/`](./study/RESULTS.md)                     | `study/`, each folder's own                           |
| 13. Thirty late probes of ten wanted behaviors  | [`late/`](./late/RESULTS.md)                       | `late/`, each folder's own                            |
| 14. Eleven gaps and a saved reply               | [`x/`](./x/RESULTS.md)                             | `x/`, each folder's own                               |
| 15. The study at four applications              | [`study/RESULTS2.md`](./study/RESULTS2.md)         | `study/`, each folder's own                           |
| 16. False answers about kept work, and the door | [`x/RESULTS.md`](./x/RESULTS.md)                   | `x/`, `study/{door,reads,fill}/`                      |
| 17. What the evidence asks of a proposal        | this report                                        | the folders it names                                  |

## 1. One complete Notes program

**The page** is [`Notes.ts`](./Notes.ts), 83 lines: six inputs (`save`, `find`, `archive`, `pin`, `undo`, `redo`), two
events, three outputs (`active`, `nextUndo`, `nextRedo`), a typed failure on three inputs, and Undo by a held button.
It has **no cast**, and no handler types its payload by hand. That last part is new: the declaration types every
handler through the generator's return, `Effect.fnUntraced(function* ...)` included, so the four annotations on the
fifteenth findings' page were not needed ([`types.ts`](./types.ts)).

**Control.** The three tests of the fifteenth findings (answers, events, typed failures) pass on this page too.
**Recovery and repetition.** The button, an undo and a redo by name hold across three reopens. A lost answer sent again
gets the first answer and no second reversal. An old button says `changed`. An undone save does not give its id back.

**Every compromise.**

1. **A library cannot add to the declaration.** Undo brings two inputs and two outputs. The author writes them in eight
   places: two `Rpc.make` lines, two outputs, two handlers, two reads. The library exports four schemas for this
   (`Undo.Choice`, `Undo.Edit`, `Undo.Undone`, `Undo.Redone`). A fabsh caller needs the declaration to be data on one
   page, so this is a cost of that rule and not an oversight. It grows by eight lines for each library with a button.
2. **`over([notes], { restores: [] })`.** The empty list is how the author asks for the local rule of the thirteenth
   findings. It reads as noise. Without it the page compiles, runs, and shares edits by the older rule.
3. **Failures are one union at the kernel.** The page declares `EmptyNote` on `save` and `Missing` on `archive`. The
   kernel keeps one failure schema for the whole program, so on record `find` could fail with `Missing`. Types stop an
   author from doing it. The record cannot say it.
4. **The name of an edit was a bare number.** See question 3.

**Every cast.** None on the page. In the Undo library, one: `value as Schema.Json`, where it reads a state it is over,
because a library cannot ask for the saved form of a state. It also takes `State.State<any>` three times, for the same
reason. In the stand-in for `@kalfa/program`, six, all where it hands Rpc schemas to the kernel as plain records.

**Every missing primitive.**

- **The saved form of a state, for a library.** Undo compares and marks values. It is right only where the saved form
  is the value itself.
- **`Patch` is not public.** Undo imports the kernel's `Patch.ts` by path to pick fields out of a change.
- **A handler cannot see its message id or its place.** So a library cannot name an edit at the time it is made, only
  in a watcher. That worked here. It would not for a library that must answer with the name in the same step.

**What this cannot tell us.** One page by one author who also wrote the library. Whether another author would find
`restores: []`, or would place the eight lines right, is not tested here.

## 2. An answer that cannot be saved

A handler writes its note and then gives an answer of the right type and a wrong value (`id: 2.5` for a whole number),
or dies. [`Flawed.ts`](./Flawed.ts) is that page, made three times. The strategy is one option of the stand-in,
`recover`, and the kernel is not changed.

|                                | `stop` (the kernel today)                 | `refuse`                     | `keep`                              |
| ------------------------------ | ----------------------------------------- | ---------------------------- | ----------------------------------- |
| The bad message, `m2`          | `Stopped`                                 | typed failure `Unanswerable` | answer `Unanswerable`, `kept: true` |
| Its note and event             | not kept                                  | not kept                     | **kept**                            |
| A read right after             | `Stopped`                                 | works                        | works                               |
| The next save, `m3`            | told `Stopped`, **and kept to run later** | saved                        | saved                               |
| Reopen, same code              | `Stopped` again                           | open                         | open                                |
| After the code is mended       | `m2` and `m3` both run, in order          | nothing runs                 | nothing runs                        |
| `m2` sent again after the mend | **its right answer, id 2**                | `Unanswerable`, for good     | `Unanswerable`, for good            |
| The text sent as a new message | saved a second time                       | saved once                   | **saved a second time**             |
| Steps on record                | 4 steps                                   | step, failed, step, step     | 4 steps                             |

**Control.** A good answer and a typed failure behave the same under all three (the first and last rows of each test).

**The smallest counterexample for each.**

- `stop`: one caller, one bad save. Every other caller of that notebook is shut out, reads too, until somebody ships
  code. And a caller who is told `Stopped` cannot know that its message was kept: it sends again and has its note twice.
- `keep`: the caller hears "no answer", sends again after the mend, and has its note twice. It keeps the write and
  loses the one thing that would tell the caller so.
- `refuse`: none found on these moves. The cost is that `m2` never gets a right answer under that id. The caller must
  send a new message. Its typed failure says so.

**A handler that dies** (after its write): `refuse` and `keep` both keep nothing, since nobody knows how far it got.
The notebook stays open and the message has its one answer.

**What I would take to Chief 1:** `refuse` as the rule for a bad answer and a dying handler, because it is the only one
of the three where no caller is shut out and no write is doubled. How sure: sure for these moves, less sure for a
program where the bad answer is permanent for a class of input (every such message then fails for good, which is what
a caller should see, and what `stop` hides behind an outage). Cost: about 40 lines in the wiring, one more failure in
the program's union, and one encode of each answer inside the step.

**What `refuse` gives up.** Under `stop`, a mend makes the old message right. Under `refuse` the message is spent. If
"the fix replays the queue" matters more than "the notebook stays open", `stop` is the one to keep, and then a way to
set one message aside is still missing (the checker's `Q1` and `Q2`).

**What this cannot tell us.** The check runs in the stand-in, on the handler's answer. An event that does not fit its
schema, a state value that does not fit, and an answer of a command (`onSuccess`) are other doors to the same stop and
are not closed here. A watcher that dies is not either: see question 4.

## 3. The name of a captured edit

The sixteenth findings' button held the place of the edit's step in its process's record, a number. Two processes
count alike. So I gave the library a second way to name an edit, `origin`: a mark made once for the history, the place,
and a mark of what the edit changed (`c97ce832.4.4279659286`). Both ways run on the same moves.

| Move                                                            | `place`                      | `origin` |
| --------------------------------------------------------------- | ---------------------------- | -------- |
| Restart, then click                                             | undone                       | undone   |
| An old button after a newer edit                                | changed                      | changed  |
| **A button of notebook A sent to notebook B**                   | **undone: B's note is gone** | changed  |
| The same, when both hold the same text                          | undone                       | changed  |
| Code replaced, record kept                                      | undone                       | undone   |
| **Notebook thrown away and made again with the same save**      | **undone**                   | changed  |
| A button made before the record was copied, clicked in the copy | undone, in the copy alone    | the same |
| **Two copies go apart, a button of one clicked in the other**   | **undone: another edit**     | changed  |
| Two callers click one button, two message ids                   | one undone, one changed      | the same |
| The same click, same message id, in two copies of the process   | one reversal, one answer     | the same |
| Undo, then redo                                                 | the edit keeps its name      | the same |
| An undo name sent to redo, a name never given, an empty name    | changed                      | changed  |

**The smallest counterexample:** two notebooks, one save in each, one click. With `place`, the button of the first
takes back the note of the second, and answers `undone`.

**Control.** The three button cases of the sixteenth findings pass under both.

**Undo then redo.** The redo button holds the same name the undo button held. An undo button from before the undo is
`changed` while the edit is undone, and works again after the redo. I think that is what a person means by "this
edit". It does mean a button is not spent by being used once.

**What `origin` still cannot tell apart:** two copies of one record that then make the very same change at the same
place. They share a name. Taking it back in either takes back an equal edit, so no wrong value follows, but it is one
name for two events.

**Cost.** About 20 bytes more per edit on record, and a name that is a string. 12 lines in the library.

**What this cannot tell us.** The mark of the history is made with `crypto.randomUUID` inside a watcher. A watcher
runs once for a step and its writes are kept, so replay does not make it again, and the tests reopen to show that. But
a step that makes a random value is a thing the product may want to forbid, and then the kernel has to hand out the
process's own id or a nonce. I did not test a process id as the origin, since a library cannot read it.

## 4. Three libraries that do not know each other

[`lib/Audit.ts`](./lib/Audit.ts) keeps one line for each step that changed something. [`lib/Search.ts`](./lib/Search.ts)
keeps an index of the words of one list and follows every step that changes it. Undo is the library of the other
findings. None imports another. [`Shelf.ts`](./Shelf.ts) is one page that takes them from a list of lines.

**Control and order.** With all three, the six orders of their lines give the same answers, outputs and events, and
records of the same size byte for byte (775, 1021, 37, 815, 36, 844, 37). Each library alone and each pair does its own
part the same. Their costs add up to the byte (Audit with Search), or to one audit line more (Audit with Undo, since
an undo is a step that Audit writes down). Search follows an undo that it knows nothing about: after the archive is
taken back, `find` gives the note again.

**Where they do not coexist.** Five counterexamples, each one test.

1. **A veto.** Audit refuses when its trail is full. The author's `archive` is refused, and so is **Undo**: the reader
   cannot take back an edit because another library's quota is spent. No line of the page can say "this library may
   not refuse". Recovery is clean: with a bigger trail the same button works, and the refused message stays refused.
2. **A stop.** A bug in Audit's watcher stops the process at every input, reads too. Guarding the page's answers
   (question 2) does not help: the death is after the handler, where no code of the author runs. When the library is
   mended, every message that was sent runs in order.
3. **A stale index.** Search is retired for one save and comes back: `find` misses the note, with no sign. Keeping a
   mark of the list beside the index cures it (`checked`, 4 lines). A library is not told that it was away.
4. **A hole in the trail.** Audit is retired for one save and comes back: its trail has two lines for three notes, and
   nothing marks the gap. Audit has no value to mark, so it has no cure of its own. Undo does know it was away
   (`Blocked, away`), because it keeps marks.
5. **One name for two.** Undo and Audit both made as `edits` are not refused. `State.retire("edits")` then means both,
   and taking Audit out fails with "is retired and made". The same library twice under one name is refused.

And one that is about the author and not the libraries: a library that the author calls **inside a handler** with a
reversible state of its own ([`lib/Tally.ts`](./lib/Tally.ts), a count). Under Undo's local rule every save is
`Blocked, shared` until the author names Tally's state to Undo (`restores: [tally.state]`). So the libraries need not
know each other, **the author must**, and a library has to hand out its state for that. A library that keeps its state
private cannot be composed with Undo's local rule at all.

**Taking one out.** Deleting a line is refused at open, by name, with both cures in the message. Retired, the other
two go on. Back while still retired is refused.

**Missing primitives.** A way for a library to learn that steps ran without it (a place it last saw, given at
construction). A rule for what a watcher's death does that is not "stop the page". Whether a watcher may refuse a
step that another library made is a product call, and today the answer is yes for all of them.

**What this cannot tell us.** I wrote all three libraries tonight, knowing the kernel. A library written by somebody
who has not read `Step.ts` would likely write its state in a handler, as Tally does, and meet Undo's rule. Three
libraries is also few: the watchers are sorted by name, so order holds for any number, but I measured three.

## 5. The smallest durable state a third-party library needs

**In short.** Six libraries use five operations of the kernel between them, and four of the six use three: make a
named state, read it, change it inside a step. Effect already has the read and write shape (`KeyValueStore`) and has
no way to keep several writes together with a step. tea has a third answer that needs no interface at all: the library
is pure and the author keeps its value. All three give the same result on the same moves. The same Effect library on a
store outside the kernel counts five saves where two were kept.

**What I read.** Effect at `Effect-TS/effect-smol` `3a1128c76` (1,510 commits of history) and the released 4.2.2 in
the lab. tea at `kamp-us/tea` `ea67da9d7` (620 commits). Both are read-only clones outside this repository.

| Source                                                                                                    | The interface a library gets                                                                                                        | Kept together with what                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Effect `KeyValueStore` (`unstable/persistence/KeyValueStore.ts`)                                          | `get`, `set`, `remove`, `clear`, `size`, `keys` by string key; `prefix` for a namespace; `toSchemaStore` for typed values           | Nothing. The file has no word of a transaction, a batch or an atomic write. `layerSql` was added in April 2026 (#1962)                                                                   |
| Effect `Persistence` (same folder)                                                                        | `get` and `set` of an `Exit` by a request key, with a time to live                                                                  | Nothing. Built on `KeyValueStore`, SQL or Redis                                                                                                                                          |
| Effect `EventJournal.write({ event, primaryKey, payload, effect })` (`unstable/eventlog/EventJournal.ts`) | One entry and the effect that handles it                                                                                            | **Each other**: `SqlEventJournal` wraps the two in `sql.withTransaction`. This is the one all-or-nothing durable write in Effect, and it is one event with one handler, not named states |
| Effect `Activity` (`unstable/workflow`)                                                                   | A named effect whose result is remembered                                                                                           | The workflow run. It is a result, not a state                                                                                                                                            |
| tea `Store<S>` (`src/runtime-types.ts`)                                                                   | `load`, `save(state, msg?)`, `migrate(raw)` for the **whole** model                                                                 | The message: `save` is awaited before that transition's commands start. A host seam, not a library seam                                                                                  |
| tea `Journal` (`src/internal/journal/index.ts`)                                                           | `read(stream, after)`, `append(stream, records)`, and `appendFenced` with an expected head                                          | One nonempty batch, all or none. Opaque text                                                                                                                                             |
| tea `liftSlice(key, state, result)` (`src/compose/index.ts`, September 2026, #235)                        | **None.** A library ("battery") is pure state and verbs over it. The author puts the slice in the model and lifts the verb's result | The author's own transition                                                                                                                                                              |
| The kernel here                                                                                           | `State.make`, `get`, `modify` in a step, `Step.after` for a whole step, `Step.apply` for changes                                    | Every write of one step, with its events and its answer                                                                                                                                  |

**What tea's history adds.** The slice helper was added because three places had written the same one-key rebuild by
hand, and a defect had escaped in the order of a read over three slices. The agent later got "its own domain state in
the Model through a pure fold hook" (#1021, November 2026), which is a watcher written as a pure function. tea never
gave a library a store of its own. Its `Store` grew by optional widening beside the three methods (`fenced` in #143,
refusal in #316, a boundary tag in #1011), never by changing them.

**What each library here really uses** (counted in the source).

| Library                     | Operations                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------------- |
| Sequence, Tally             | `make`, `modify` (and `get`)                                                                   |
| The `KeyValueStore` adapter | `make`, `get`, `modify`                                                                        |
| Audit, Search               | `make`, `get`, `modify`, `Step.after`                                                          |
| Undo                        | those four, and `Step.apply` with the pure helpers on a change (`invert`, `apart`) and `Patch` |

So the smallest interface is three operations for a library the author calls, one more for a library that watches,
and one more for a library that reverses. `set` and `update` are `modify`. `State.family`, `rename`, `retire` and
`migration` were used by none of the six. They are the author's tools, not a library's.

**The experiment.** One library, a count of saves, in three shapes plus a control ([`state/Till.ts`](./state/Till.ts)).
The moves: a save, a save rejected after the library wrote, the first message again, a write from a read, a reopen, a
save whose handler dies after the library wrote and runs again at the next open, and an undo.

|                                                         | cell (kernel state) | slice (tea's way) | kv (Effect's `KeyValueStore` in the kernel) | file (`KeyValueStore` outside the kernel) |
| ------------------------------------------------------- | ------------------- | ----------------- | ------------------------------------------- | ----------------------------------------- |
| Count after two kept saves and one undo, right answer 1 | 1                   | 1                 | 1                                           | **5**                                     |
| A rejected save is counted                              | no                  | no                | no                                          | yes                                       |
| The save that died and ran again                        | once                | once              | once                                        | twice                                     |
| Undo takes the count back                               | yes, once named     | yes, once named   | yes, once named                             | no, and Undo says `Ready`                 |
| A write from a read                                     | does not compile    | does not compile  | **compiles, fails when run**                | compiles, and is kept                     |
| The library knows Kalfa                                 | yes                 | no                | no                                          | no                                        |
| Lines on the author's page                              | 1                   | 2                 | 1, and the adapter's 25 once                | 1                                         |
| Bytes of the first step                                 | 489                 | 471               | 576                                         | 365                                       |

**The smallest counterexample** is the control: one rejected save. With a durable store that is not the kernel's, the
library's write stays though the step was refused. This is the one thing we own that Effect does not have.

**The cast.** [`state/Kv.ts`](./state/Kv.ts) is 25 lines and has one cast, and the cast is the finding:
`KeyValueStore`'s operations say they need nothing, the kernel's writes need the running step. So an Effect library
runs unchanged inside a step, and the type cannot say "only inside a step". A write from a read is refused when it
runs, with a missing `CurrentStep`, where a kernel state refuses it at compile time.

**What I would take to Chief 1.**

1. **Do not design a state interface for libraries. Publish two shapes that already exist.** A pure slice for a
   library with no cross-cutting part (tea's shape, no interface, the author owns the state, so Undo's rule and
   `retire` need nothing from the library). And Effect's `KeyValueStore` over one state for a library that already
   exists in the Effect world. Why: both passed every test the kernel state passed. Cost: 25 lines for the adapter,
   and the loss of the compile-time check for the second. How sure: sure for a called library, not for a watching one.
2. **A library that watches needs `Step.after`, and that is the only part with no counterpart in Effect.** tea's fold
   hook is the nearest thing, and it is pure, which would also close the veto and the stop of question 4: a pure fold
   cannot refuse and cannot write outside its own value. I did not build that yet.

**What this cannot tell us.** I did not run a large real Effect library (`PersistedCache`, `RateLimiter`) on the
adapter: both read the clock for a time to live, and a clock inside a step is its own question. The adapter keeps all
keys in one state, so two keys cannot be given to Undo apart. The byte counts are for a count, the smallest value there
is. I read history by commit subject and three commit bodies, not every change.

## 6. Three programs that are not Notes

[`programs/Board.ts`](./programs/Board.ts) is a board of cards that are moved. [`programs/Bank.ts`](./programs/Bank.ts)
keeps accounts in a family, moves money between two of them, and has a rule over every step.
[`programs/Jobs.ts`](./programs/Jobs.ts) asks for work outside the process and gets its result later. All three are on
the API that survived questions 1 to 3: the author page, bad answers refused, edits named by origin, Undo by button.

**Control.** All three compile with no cast and no payload typed by hand, and their plain moves pass: answers, typed
failures, events, outputs. The author page itself holds. What does not hold is around it.

**Where the design fits Notes and not these.** Each line is one test.

| #   | What Notes never asked                                     | What happens                                                                                                                                                                                           | Measured                                                                |
| --- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| 1   | A read with an argument (Bank: the balance of one account) | An output takes no argument. The read becomes an input, and so a step on record                                                                                                                        | 10 reads, 10 rows, about 37 bytes each                                  |
| 2   | State kept by key (Bank: a family)                         | Undo is given states, and a family is not one. Under the local rule the first `open` is `Blocked, shared` and stays the top of the history for good. Under the older rule a transfer is no edit at all | No edit of the bank can be taken back                                   |
| 3   | A list that is reordered (Board)                           | A change is kept by place in the list. A reorder is kept as most of the list, and twice, for Undo                                                                                                      | In 100 cards: a rename 542 bytes, one place 5,403, last to front 13,650 |
| 4   | An answer that comes later (Jobs)                          | The input answers with the job's id. The result is a second step that nobody clicked. After it, the `start` is `Blocked, moved` for good                                                               | 2 steps a job                                                           |
| 5   | Undo of a step that asked for outside work (Jobs)          | `undone`: the state goes back and **the ask does not**. The fetch runs, runs again after a restart with the same request id, and answers to a job that is gone                                         | 2 runs, 3 steps, for a job nobody has                                   |
| 6   | An outside answer that does not fit (Jobs)                 | The job stays `running`: no step, no event, no failure. The process goes on, and a reopen asks again                                                                                                   | Silent until the outside is mended                                      |
| 7   | A rule over every step (Bank: a transfer keeps the total)  | It works as a watcher: the step is refused whole. The caller gets `StepRefused`, which the input never declared                                                                                        | The contract of every input is wider than its page says                 |
| 8   | The value before a step (Bank's rule needs the old total)  | A watcher is given changes and not the values before. Remembered in a variable, the first good transfer after a reopen is refused                                                                      | Cure: a state that the watcher writes, 3 lines                          |

**What did not go wrong, against my expectation.** Taking back an edit after a reorder never changed the wrong card.
Only the newest edit can be taken back, so the places in its change are always the places now.

**What the author page lacks for these.** `Command` and `Step` come from the kernel, since the page API of the
fifteenth findings has inputs, events and outputs only. Two of three programs needed one of them.

**What I would take to Chief 1.**

- **Lines 2, 4 and 5 are one finding: Undo as built is a tool for a program whose every edit is a click on plain
  states.** Smallest cures, none built: let `over` take a family; let an edit with a request be `Blocked, asked`
  and never `undone`; say on the page which inputs are edits. How sure: sure of the three failures, not of the cures.
- **Line 1 wants a decision, not code:** either an output may take an argument, or a read that is an input is told
  apart from an edit and is not kept. Today `find` in Notes has the same cost, and nobody saw it because Notes reads
  rarely.
- **Line 7:** `StepRefused` (and `Unanswerable` of question 2, and `Stopped`) belong in what a caller is told an input
  can end with. Today the declaration is silent on all three.

**What this cannot tell us.** Three programs by the person who built the API. Each is under 90 lines, so nothing here
is about size. Jobs talks to a fake outside, and at-least-once is all that was shown. I did not try a program with a
clock, or one that takes its arguments at the start, as Brief does.

## 7. A rival Program API

**In short.** The rival is one model, pure steps, and libraries as slices and folds. On the tests of questions 1, 2,
3, 4 and 6 it matches the candidate where the candidate was right and passes eight cases where the candidate failed.
It loses on four things, and one of them (a contract apart from its code) is the reason the candidate has the shape it
has. I did not favor either: the same kernel is under both, and the same tests ran on both.

**The rival** ([`rival/Machine.ts`](./rival/Machine.ts), 336 lines over the kernel). A program is one object.

```ts
const N = Machine.model({ notes: List, next: Schema.Int });
export const Notes = Machine.make("notes", {
  model: N.fields,
  init: () => ({ notes: [], next: 1 }),
  inputs: {
    save: N.input({
      payload: { text: Schema.String },
      success: Note,
      error: EmptyNote,
      run: (model, { text }) => {
        if (text.trim() === "") return Machine.fail(new EmptyNote());
        const note = { id: model.next, text, archived: false, pinned: false };
        return {
          model: { notes: [...model.notes, note], next: model.next + 1 },
          answer: note,
          events: [["saved", { id: note.id }]],
        };
      },
    }),
  },
  outputs: { active: N.output(List, (model) => model.notes.filter((note) => !note.archived)) },
  events: { saved: Schema.Struct({ id: Schema.Int }) },
  uses: [Undo.use("edits", { over: ["notes"] }), audit(), search("search", { of: "notes", ... })],
});
```

- A handler is a pure function of the model and the payload. It gives the keys that change, an answer, events and
  asks for outside work, or a typed failure. Nothing is written before it has ended and its answer was checked.
- An output is a pure read of the model and may take an argument.
- A library is one `Use`: a slice of the model, a pure fold that is given the model before and after every step, and
  inputs and outputs of its own, which join the program's declaration.

**The comparison.** Every line is a test in [`test/rival.test.ts`](./test/rival.test.ts), against the candidate's test
of the same thing.

|                                                                                       | Candidate (author page on the kernel)                       | Rival                                                                  |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------- |
| Notes: answers, typed failure, events, Undo and Redo by button, reopen, a lost answer | passes                                                      | passes                                                                 |
| A library with a button, on the author's page                                         | 8 lines in 4 places                                         | **1 line**                                                             |
| The declaration as data, libraries included                                           | the author writes the libraries' part                       | the libraries add their part                                           |
| A bad answer, a handler that dies                                                     | 3 strategies to choose from, `refuse` is 40 lines of wiring | **nothing to choose**: the message fails, nothing was written          |
| A button of another notebook                                                          | `changed`, after question 3's change                        | `changed`                                                              |
| Three libraries in any order                                                          | the same record, to the byte                                | the same record, to the byte                                           |
| A library whose quota is spent                                                        | **vetoes every step, Undo included**                        | cannot refuse. Its slice says `full`, the author may act on it         |
| A bug in a library's watcher or fold                                                  | **stops the page at every input**                           | set aside: the step is kept, the model says which library is behind    |
| A library away for a while, then back                                                 | Search stale, **Audit has a hole it cannot see**            | Audit writes `missed: 1`. Search reads right                           |
| A library called in a handler, and Undo                                               | blocked until the author names the library's state          | the slice is a key of the author's model                               |
| Two libraries under one name                                                          | let in                                                      | refused when the program is made                                       |
| A read with an argument (Bank)                                                        | an input: 10 reads, 10 steps on record                      | **an output: 10 reads, 0 steps**                                       |
| Undo over keyed state (Bank)                                                          | **cannot**                                                  | `undone`                                                               |
| A rule over a step (Bank)                                                             | a watcher. The caller gets `StepRefused`, undeclared        | a function around the handler. Its failure is **declared**             |
| The value before a step, for a rule                                                   | not given                                                   | both models are given                                                  |
| Undo of a step that asked for outside work (Jobs)                                     | **`undone`, and the ask goes on**                           | `Blocked, asked`                                                       |
| One save at 100 notes, two runs                                                       | 5.5 and 6.6 ms, 740 bytes                                   | 7.5 and 8.9 ms, 771 bytes                                              |
| One save at 1,000 notes, two runs                                                     | 46.8 and 40.6 ms, 754 bytes                                 | 58.7 and 63.6 ms, 786 bytes                                            |
| Casts on the author's page                                                            | 0                                                           | 0                                                                      |
| Casts in a library                                                                    | 1 in Undo                                                   | **8 in Undo, 4 in the other two**: a slice is `unknown` to the library |
| Lines of the Undo library                                                             | 408, with field picking and two sharing rules               | 160, with neither                                                      |

**Where the rival loses, and how badly.**

1. **A contract apart from its code.** The candidate's `Program.make` is data that a caller imports without the
   implementation, and `toLayer` gives the code. That is what let question "replace Notes without changing the
   caller" pass (the thirteenth findings). The rival's object holds both. Its `declaration` can be read as data, but
   it cannot be imported without the handlers. This is fixable (declare first, give `run` later) and then the rival
   has two places again, like the candidate.
2. **One state.** The kernel's `rename`, `retire` and `migration` work on one named state. The rival has one, so a
   new field in the model is a migration of the whole model, which I did not build. A library taken out is refused
   with a message that names the wrong cure, until the author writes `retired`.
3. **Types inside a library.** A fold is given the model as a record of unknowns, so a library casts its own slice.
4. **Cost with size.** 25 to 57 percent slower a step over two runs, 4 percent more bytes, at both sizes. The times move by a fifth from run to run ([`results/rival-cost.json`](./results/rival-cost.json) is the last run). Both designs grow with the
   list, tenfold for ten times the notes, so the gap is not the model's doing alone. Not measured: a model with large
   keys that a step does not touch, where the candidate should pay nothing and the rival still reads them.
5. **No Effect inside a step.** A handler cannot `yield*` anything. In the candidate a handler can only use state,
   events and asks too, so little is lost today. It would be lost for good.

**What I would take to Chief 1. Not "take the rival". Take four parts of it into the candidate:**

- **Write after the handler ends, not during.** It removes the whole question of recovery (question 2) and a handler
  that wrote and then died. Cost: handlers return what to write, or the kernel buffers writes and checks the answer
  before it keeps them. The kernel already buffers. How sure: sure.
- **A library's watcher is a pure fold with the values before and after, and cannot refuse.** It removes the veto,
  the stop, the hole in the trail and the missing "before". Cost: a library that must refuse (a permission check)
  needs another door, and I did not build one. How sure: fairly. This is the change I would test hardest.
- **A library adds its inputs and outputs to the declaration.** One line against eight. Cost: the page no longer
  shows every input in one place. How sure: sure of the saving, not of what authors will prefer.
- **An output may take an argument.** Cost: the kernel's view takes none today. In the rival the reader computes it.

**What this cannot tell us.** I designed the rival after seeing where the candidate failed, so it is fitted to those
tests, and the candidate was not allowed the same second try. Its Undo has no field picking and no sharing rule, which
the thirteenth findings needed. Its outputs are computed by the reader from the whole model, which a real host would
not do. Nobody but me has written a page on it.

## 8. The rival's parts in the candidate's shape

**In short.** The candidate can keep its contract apart from its code and win the cases the rival won. Seven of the
eight need no kernel change, and five of those need no new API at all. One needs five lines in the kernel. One thing
stays: a library that uses the kernel's watcher directly can still veto and stop the page.

[`candidate2/`](./candidate2/) is the author page of the fifteenth findings with these parts. Its pages are
[`candidate2/pages.ts`](./candidate2/pages.ts): Notes with three libraries, Bank and Jobs.

| The rival's win                   | In the candidate's shape                                                                                                                                                               | Where the lines are                                                                                    | Kernel                                                                                                       |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| A library adds to the declaration | `RpcGroup.make(...).merge(UndoContract.inputs)`, `...UndoContract.outputs`, and two spreads of the library's handlers. 4 places on the page, against 8 lines before and 1 in the rival | Upstream's own `merge`. The library gives its contract as a file of data, 23 lines, with no code in it | none                                                                                                         |
| A bad answer, a handler that dies | `recover: "refuse"` is the default here                                                                                                                                                | 40 lines of wiring, from question 2                                                                    | none                                                                                                         |
| A library cannot veto             | The library is a pure fold. A full trail says `full`, and the save and the undo go through                                                                                             | [`candidate2/Fold.ts`](./candidate2/Fold.ts), 116 lines over `Step.after`                              | none                                                                                                         |
| A library cannot stop the page    | A fold that throws is set aside, and an output says who is behind                                                                                                                      | the same file                                                                                          | none                                                                                                         |
| A library is told it was away     | The fold keeps marks of the states it is over. Audit's next line says `away`. A read does not trust an index that is not fresh                                                         | the same file                                                                                          | none                                                                                                         |
| The value before a step           | The fold is given each state before and after                                                                                                                                          | the same file                                                                                          | none                                                                                                         |
| A rule with a declared failure    | A function around the handler that reads the total before and after, inside the step. `Broken` is in the input's own failures                                                          | 9 lines on the page                                                                                    | none                                                                                                         |
| Undo over keyed state             | `over([ids], { family: [account] })`. A transfer is taken back and put again, across a reopen                                                                                          | 30 lines in the Undo library                                                                           | none                                                                                                         |
| Undo of a step that asked         | `Blocked, asked`, from the start                                                                                                                                                       | about 10 lines in the Undo library                                                                     | none                                                                                                         |
| A read with an argument           | `reads: RpcGroup.make(Rpc.make("balance", ...))`: a read is declared like an input, typed by upstream's `Rpc`, and is no step. 10 reads, 0 rows. A write in a read does not compile    | 95 lines of wiring                                                                                     | **5 lines**: a view may be a function ([`candidate2/view-argument.patch`](./candidate2/view-argument.patch)) |

**Control.** The kernel's own 155 tests pass before and after the five lines. The cases of questions 4 and 6 still
reproduce on the old pages: the Undo library keeps its old behavior under an option (`asks: "keep"`), and question
4's Audit is unchanged. Any order of the three library lines gives the same record on the new page too.

**What stays, and is one test.** `Step.after` is public and may refuse. Question 4's Audit, used on the new page's
kernel, still refuses the author's save and the reader's undo. A fold is a choice a library makes. Nothing makes it.
To make it the rule, the kernel would have to take the right to refuse away from `Step.after`, and then a library
that must refuse (a permission check, a quota that is a hard limit) needs its own door. I would make that door a
declared one: a check before the handler, whose failure is in the input's contract, as the rule over `transfer` is.
Not built.

**What it costs the author's page.** Notes with three libraries is 143 lines, about 40 of them the Audit and Search
folds, which I wrote on the page. The rival's page is 91, with its libraries in their own files. The page has four
places for Undo, against eight lines before and one in the rival. It has no cast.

**What it costs in types.** `Fold.ts` has one cast: a struct over a schema that is a type parameter has no fields
the compiler can read. The wiring for reads has four.

**What I would take to Chief 1.** This is the proposal I would test next with other authors, in this order:

1. The contract of a library as a file of data, joined by `RpcGroup.merge`. Sure: it is upstream's, and it compiled
   with the undeclared-handler check still working.
2. `reads` beside `inputs`, both upstream `RpcGroup`s. Fairly sure. It needs the five kernel lines, and it removes
   the question of whether `find` is an input.
3. `Fold` as the way a library watches, published beside `Step.after`. Fairly sure of the fold, unsure whether
   `Step.after` should lose its refusal.
4. The two Undo rules (`asked`, `family`). Sure of `asked`. `family` is tested on one family of plain numbers.

**What this cannot tell us.** I built the cures knowing the tests, so they fit the tests. The fold reads every state
it is over at every step, so a fold over a large list pays for it: not measured. A fold over a family is not built.
The read's payload is checked and a bad one is a defect, not a typed failure. Two libraries that both give an input
named `undo` cannot be merged, and I did not build the renaming.

## 9. What a step costs as the list grows

**The kernel alone is nearly flat. The tenfold growth of question 7 was the Undo library's history, kept whole in one
state, and it grows with the number of edits and not with the number of notes. I expected the plain page to be linear
already, and it is not.** [`cost/pages.ts`](./cost/pages.ts), [`cost.test.ts`](./test/cost.test.ts),
[`results/step-cost.json`](./results/step-cost.json). One run, in milliseconds for one step, after the list was filled
one save at a time (so a list of 1,000 notes has a history of 1,000 edits).

| The page                            | Save at 100 | at 500 | at 1,000 | Pin at 1,000 | Bytes kept, one save at 1,000 |
| ----------------------------------- | ----------- | ------ | -------- | ------------ | ----------------------------- |
| No library, one list in one state   | 1.9         | 2.5    | 3.6      | 5            | 236                           |
| Undo, every edit kept               | 4.8         | 25.5   | 47.3     | 44.6         | 614                           |
| Undo, the last 50 edits kept        | 4.4         | 6.2    | 8.6      | 10.5         | 646                           |
| A fold over the list (Search)       | 2.9         | 7.7    | 14       | 15           | 440                           |
| Undo and the fold                   | 6.7         | 25.1   | 55.1     | 53.3         | 818                           |
| No library, one state for each note | 1.5         | 1.1    | 0.9      | 0.8          | 242                           |
| One state for each note, Undo       | 4.4         | 30.2   | 46.5     | 48.6         | 680                           |
| One state for each note, Undo of 50 | 3.9         | 8.6    | 9        | 9.8          | 712                           |

- **Plain:** 1.9 to 3.6 ms over ten times the notes. The kernel keeps a patch and not the list, and the bytes say so.
- **Undo:** 4.8 to 47.3 ms. With one new option, `keep: 50`, the same page costs 8.6 ms. The history is one state, and
  the kernel decodes, encodes and compares all of a state that a step touches, about twelve passes over it.
- **A fold over the list** is linear, 2.9 to 14 ms: it reads the whole list and its own marks at every step.
- **One state for each note** is flat without a library (0.9 ms at 1,000), and Undo's history brings the growth back.
- A read costs 0.1 to 0.3 ms at every size.

**What this means for the API.** A state that only grows (a history, a log, an audit trail) is the expensive shape,
and the kernel has no word for it. The cures to try: a history as a family with one member for each act, chunks, or
an append-only state in the kernel. A worker measures them, with the history kept whole, at 10,000 notes
([`w-cheap-undo/`](./w-cheap-undo/)).

**What this cannot tell you.** One run on one machine; question 7's two runs differed by a fifth. Notebook size and
history depth grew together here, so the split between them is read from `keep: 50` and from the keyed page, not from
a grid. Filling 4,000 notes took over ten minutes, so the largest size is 1,000. `keep` drops history, so it is a
limit and not a cure.

## 10. A library that must refuse

**Upstream already has the declared door: `RpcMiddleware`. Its failure joins the error of every input it is put on,
in the type and in the saved schema, and where `.middleware` stands on the author's page says which inputs a library
may refuse. The veto of question 4 becomes the author's choice, in the contract.**
[`candidate2/guards.ts`](./candidate2/guards.ts), [`guards.test.ts`](./test/guards.test.ts), 7 tests.

```ts
const Vault = own.middleware(Permission).middleware(Quota).merge(UndoContract.inputs, lock); // Undo is free
const VaultStrict = own
  .merge(UndoContract.inputs)
  .middleware(Permission)
  .middleware(Quota)
  .merge(lock); // Undo is under both
```

| Case                               | What happens                                                                                             |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Control: unlocked, under the quota | saves, takes back, puts again                                                                            |
| Locked, a save                     | `Denied`, a typed failure of `save`. Nothing kept, the process stays open                                |
| The same message after the unlock  | still `Denied`: one answer for one message id. A new message is saved                                    |
| Locked, an Undo click, first page  | `undone`. On the strict page the same click is `Denied`                                                  |
| A hard quota                       | a fold that counts and a check that reads the count. At the limit `Full`, declared, and Undo still works |
| A check that dies                  | a failure of that one message, the process stays open                                                    |
| A check declared with no code      | refused when the process opens, by the names of the check and the input                                  |

**What it took.** About 25 lines in the stand-in wiring ([`../author/kalfa.ts`](../author/kalfa.ts)): each handler is
wrapped in the group's middleware, and the middleware's failures join the input's failure schema. No kernel change.
The page gives the checks' code in a `middleware` field next to `inputs`.

**What this cannot tell you.** Upstream runs middleware inside `RpcServer`, and I run it by hand, so its `provides`,
its `optional` and its client side are not tried. A check covers the inputs it is put on and nothing else: an answer
of outside work, a step a watcher makes and a start step are outside it, so a rule that must reach every step still
needs the kernel. A check runs inside the step, so it can write state before it refuses; under `refuse` that write is
not kept, and I did not test the other strategies. A worker ports the six older libraries through these doors to find
the one that does not fit ([`w-libs/`](./w-libs/)).

## 11. What the workers found

After 06:42 UTC the owner allowed child cloud sessions. Each worker has its own folder `w-*/` here, with its own
`LOG.md` (predictions first), `REPORT.md` and tests, and wrote nowhere else. I read each report's top and ran each
folder's tests after the merge. A worker's finding is its own: where I checked it myself, the row says so.

**First wave: the weakest assumptions left, and the engineering chief's five.**

| Folder                                          | The question                                     | The answer, in one line                                                                                                                                                                                                                                      | Tests              |
| ----------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ |
| [`w-week/`](./w-week/REPORT.md)                 | One command that replays a bad week              | **The first wrong answer: after a copy, the retry of a lost `archive` archives the wrong note.** In place is right in 6 orders. A copy filled with the old inputs under their own ids is right, and the contract cannot do it                                | 25                 |
| [`w-attack/`](./w-attack/REPORT.md)             | Break candidate 2                                | **My fold broke four ways, and one stopped the page.** A middleware can run a handler twice or swallow a declared failure. Two libraries that give `undo` merge in silence. Undo over a family, the refusal's record and the read that cannot write all held | 33                 |
| [`w-outside/`](./w-outside/REPORT.md)           | A job that starts work outside                   | The API can say "asked, not known", by a workaround on the page. 17 moves, two kinds of worker, executions counted. A cancel can say `canceled` for work that ran                                                                                            | 9                  |
| [`w-delete/`](./w-delete/REPORT.md)             | Delete one concept at a time                     | The smallest version: two `RpcGroup`s (`inputs`, `reads`) and events. `outputs`, `State.family`, the Search watcher and `restores` go. **Without `reads`, a `find` runs every watcher and Audit loses its `away`**                                           | 11 on the smallest |
| [`w-doors/`](./w-doors/REPORT.md)               | Every door to a stopped process                  | Ten doors, one place. **13 kernel lines**: a step that cannot be kept is one `refused` record, and the next message runs                                                                                                                                     | 12                 |
| [`w-author-c2/`](./w-author-c2/REPORT.md)       | Three programs on candidate 2, by another author | Would choose it. Worst: **nobody knows who sent a message**; Undo by whole state decides the shape of state; a read cannot fail and a rule does not reach a timer's step                                                                                     | 15                 |
| [`w-author-rival/`](./w-author-rival/REPORT.md) | The same three on the rival                      | Would choose it for one author and no timers. Worst: the sender again; a rule is a wrapper that Undo goes around (a free count of -5); outside work of one name is a queue                                                                                   | 18                 |
| [`w-rpc/`](./w-rpc/REPORT.md)                   | How much can upstream `effect/rpc` own           | The caller's typed client whole (`RpcClient.makeNoSerialization`), and the author's types. Not the step, not the durable id (upstream's request id starts at 0 in each process), not the refusal of an undeclared handler                                    | 19                 |
| [`w-libs/`](./w-libs/REPORT.md)                 | The six older libraries through the four doors   | All six go through. The right to refuse can leave the kernel, but a host then cannot put a rule on an answer of outside work or on a start step                                                                                                              | 13                 |
| [`w-replace/`](./w-replace/REPORT.md)           | Replace a program whose contract holds a library | Yes for the code. The held button dies safely (`changed`). **The contract is not guarded: nine changes, none refused, five replay as a defect.** A fold added to a record with data says it is fresh                                                         | 38                 |
| [`w-third/`](./w-third/REPORT.md)               | A third design to beat both                      | `Pact`: a contract value, pure handlers, and a model typed from the libraries' slices. Wins on types, ties on recovery (it runs on the rival's step), loses a place for each library, and has no outside work                                                | 16                 |

**Second and third waves: what the first wave exposed.** The judge and the cheap Undo are two of the engineering
chief's five and reported late.

| Folder                                          | The question                                              | The answer, in one line                                                                                                                                                                                                                                                                                                                                                                                                              | Tests          |
| ----------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| [`w-judge/`](./w-judge/REPORT.md)               | An independent judge, written from the contract alone     | **No proven bug in Notes. Three things the contract does not say**: when a new edit empties the redo list (a rule that took five tries to state, with corners at 7 or 8 moves), a kept undo button also works as a redo button, a used id with other content is a defect. It caught 10 of 12 planted mistakes and missed two. 11,110 enumerated, 10,000 random on the fast store, 300 on the real store with a kill after every move | see its report |
| [`w-cheap-undo/`](./w-cheap-undo/REPORT.md)     | Undo within twice plain at 10,000 notes, all history kept | **Met, by a small margin: 47 to 50 ms against 26 plain, flat in depth.** One small state for each edit, 152 lines. The library's 96 tests pass unchanged. Reopen grows with depth in both                                                                                                                                                                                                                                            | 96             |
| [`w-attack-undo/`](./w-attack-undo/REPORT.md)   | Break the Undo library                                    | **Nine breaks, none a silent wrong write through a stale patch.** Worst: `asks: "block"` does nothing for the plain `undo` (my own miss in question 8); a step that changes only a field that does not go back empties the whole history; two Undo libraries over one state turn undo into a switch. Three mended in a copy                                                                                                          | 21             |
| [`w-sender/`](./w-sender/REPORT.md)             | Who sent this message                                     | **One field of the saved message, set by the host.** Upstream carries it to the code and `RpcMiddleware` checks it. 60 lines of wiring, no kernel line. Room loses `who` in four payloads and the hand-written `unsay`. A header is not saved, so it cannot be where the name is kept                                                                                                                                                | 32             |
| [`w-contract/`](./w-contract/REPORT.md)         | Guard the contract                                        | Two guards: **a replay that no longer reads is a declared refusal, never a defect (7 kernel lines)**, and at open every saved line is decoded with today's schemas (45 lines, 19 ms for 10,000). Not a fingerprint: it refuses moves where every saved line still fits                                                                                                                                                               | 12 and more    |
| [`w-time/`](./w-time/REPORT.md)                 | Time and timers                                           | Give a handler upstream's `Clock`, set to the time its message came in, saved with it: **21 kernel lines**. A timer is outside work with its due time in the payload. Missing: a way for a handler to drop a request                                                                                                                                                                                                                 | 17             |
| [`w-talk/`](./w-talk/REPORT.md)                 | One program uses another                                  | One call that names the other's contract, then a typed line for each ask: `Peer.ts`, 68 lines, built from the two `RpcGroup`s. Eight things the API cannot say, listed there                                                                                                                                                                                                                                                         | 15             |
| [`w-copy/`](./w-copy/REPORT.md)                 | A copy that is safe for late messages                     | **Copy the whole record below the program**: states, inbox, saved answers, history. The host owns it. Right in all six orders of the week. One line of harness here; inside a live store it is not built                                                                                                                                                                                                                             | 52             |
| [`w-candidate3/`](./w-candidate3/REPORT.md)     | Every mend in one place                                   | Six mends fit with no kernel change, and six things stay broken: a middleware can still swallow, an answer type that changes replays as a defect, a state changed and put back hides a late fold                                                                                                                                                                                                                                     | 69             |
| [`w-author-small/`](./w-author-small/REPORT.md) | A new author on the smallest version                      | **Would choose it over the larger one, and missed none of the deleted concepts.** 0 casts, 0 trips to the kernel, 12 tests passed on the first run. Cannot say: a read that fails, and the sender                                                                                                                                                                                                                                    | 12             |
| [`w-year/`](./w-year/REPORT.md)                 | What a year costs                                         | **Age costs disk and nothing else measured**: 0.2 to 1 GB for a year of one save a minute, and a small state opens in 20 ms after 40,000 steps. What costs time is the size of the state now. Undo hurts first: 4.3 s to open at 10,000 notes even with `keep: 50`                                                                                                                                                                   | see its report |
| [`w-races/`](./w-races/REPORT.md)               | Things at once                                            | **Nothing broke** over 13,000 seeded reads, 2,900 racing messages and 134 kill points. One hazard, with no race needed: a handler that waits once stops the process for good                                                                                                                                                                                                                                                         | 14             |

**Taken back.** Question 8 said Undo blocks a step that asked for outside work. It does for a held button. The plain
`undo` on the same history still says `undone` while the work goes on (`w-attack-undo/`, break 1). The mended copy
there closes it. Question 8's fold could stop the page (`w-attack/`), and the second fold closes that.

**What the kernel would need, counted by the workers and not built into the lab kernel:** a step that cannot be kept
is one refused record (13 lines, `w-doors/`); a replay that no longer reads is a declared refusal (7, `w-contract/`);
the step's time as the clock (21, `w-time/`); a view may take an argument (5, in the lab kernel since question 8); the
sender as a field of the saved message (0 here, by wrapping the payload, `w-sender/`); a way for a handler to drop a
request (not built). 46 lines in all for the four that were written.

**What I did with it.** [`candidate2/Fold2.ts`](./candidate2/Fold2.ts) takes the attack's mends with typed values on
both sides: the undo patch is put on the saved form and the result is decoded, a mark is made from the saved form with
its keys in order, a fold that throws keeps its old marks, and the whole watcher is guarded.
[`fold2.test.ts`](./test/fold2.test.ts) runs candidate 2's own 18 tests and the four breaks on it by swapping the
module, so no page was changed to pass: 22 tests. The first fold is kept as it was, so the attack still reproduces.

**Where my predictions were wrong.** I expected the bad week to break at the old Undo click after a layout change: it
answered `changed` every time, which is safe, and the break was the message id across a copy. I expected two
executions for the job outside: the page refuses the second ask, so it is one. I expected the watcher hook to be the
part that cannot be deleted: Notes works without it, and it is needed only for what a wrap cannot see.

## 12. A matched study, and three futures

**The answer.** Two applications, each built once on candidate 2 and once on the rival by authors who knew neither,
then changed by a maintainer who had built neither. On all four, the unchanged public client still works across the
change, every hidden check of the change passes, and all of it survives a reopen. The first builds tied as well. The
engineering chief predicted that the simpler API helps on the first build and loses that when someone else changes
the program. Neither half showed. The whole account, with the pairs, the first wrong assumption of each stranger
and the limits, is in [`study/RESULTS.md`](./study/RESULTS.md). The controls were pushed before any worker started
([`study/README.md`](./study/README.md)).

| Application        | Candidate 2 after the change                                          | The rival after the change |
| ------------------ | --------------------------------------------------------------------- | -------------------------- |
| Reservations       | client works at 40 switch points, 10 of 10 and 13 of 13 checks, 1 try | the same counts, 1 try     |
| Notes with a brief | client works at 8 swap points, 16 of 16 and 12 of 12 checks, 2 tries  | the same counts, 1 try     |

**What it adds to the comparison in section 7.** Three things, each small.

- Both changes were small because replies and announcements belong to the kernel. That is shared by both APIs.
- A read that fails is missing on both, and candidate 2 hides it: its contract accepts `error:` on a read and the
  compiler then refuses the code. That cost the one failed try of the study.
- Candidate 2's kernel can move a saved state to a new layout (`renamedFrom`, `migrations`), and a stranger with the
  examples open did not find it. I made the same change with it: 36 of 36 of the same checks, one state in place of
  two, the same length ([the probe](./study/notes/maintainer/probe/notebook.ts)). The rival passes no migration
  through, so there the hand fallback is the only way. On the rival, a required new key refuses to open an old record and says how to mend
  it ([the probe](./study/reservations/probe/required.test.ts)).

- Going back to the first version is never silent. In five builds it works whole or is refused at open by name.
  Candidate 2 closes the way back once a step of the new code reads its new state, the rival once the new feature
  is used
  ([`study/back/`](./study/back/back.test.ts), 7 tests).

**The three futures.** By each skeptic's rule, fixed first, none of the three beat its plain control. A pointer to
the moment of a decision ties with search on where the line is now. A move taught by doing it once ties with one
saved command in its best form, and in another form lost an item. A preview of a live program keeps the third
person's edits, and is no better by its rule, since a rejected preview sent one real request. I first called the
preview "beaten in part". The engineering chief checked it against the published rule and corrected me, and reran
the other two with the skeptics' scorers. What the futures ask of the program: outside work named so that a preview
can run it against a stand-in, and ids that do not clash between a preview and the original.

**How sure.** Sure of each count, I ran them. Not sure the tie holds for a change that rewrites old data or touches
a library. One maintainer and one order for each application.

**To run it.** From `lab/`: `npx vitest run findings/v1/study/`. The authors started from revision `df9638f25`, the
maintainers from `5e1d79542`.

## 13. Thirty late probes of ten wanted behaviors

**The answer.** After the owner extended the window, the engineering chief's ten questions were each probed by
three workers who did not see each other: an example on the lab's code, a plain control, a counterexample. Two
behaviors hold, four hold in part, four are missing, and every plain control took a few lines. The table, my ten
guesses with the three that were wrong, and the limits are in [`late/RESULTS.md`](./late/RESULTS.md).

What it changes in this report:

- **Section 12, going back.** After a read through the port the first version still opens. A step that reads a
  new state and writes another closes the way back. I had written "merely read".
- **Undo and outside work (sections 1 and 6).** The step that asks for outside work is blocked from Undo, as built.
  A result of that work typed in by hand while the worker was held is not, and it could be undone
  ([`late/q8-counter`](./late/q8-counter/NOTE.md)).
- **Undo across an upgrade (section 3).** A held Undo survives new code with the same state. A rename of the state
  alone ends it, safely: it answers `changed` ([`late/q9-counter`](./late/q9-counter/NOTE.md)).
- **Who sent a message (section 11).** One name in the saved message is the last hop. The lab has no forward. Played by
  hand, the first sender is gone, and a name in the body is not read ([`late/q6-counter`](./late/q6-counter/NOTE.md)).

**How sure.** Each is one tiny input. I ran every test and read every note. Ten reviewers checked the rows against
the probes, and what they said is at the end of the results file.

**To run it.** From `lab/`: `npx vitest run findings/v1/late/ --maxWorkers=2`. Seven tests are red on purpose.

## 14. Eleven gaps and a saved reply

**The answer.** In the second window eleven workers each took one gap that the sections above left open, and I ran
one probe of my own. Nine gaps close in the lab with small code, and each closure leaves a named hole. The table,
my twelve guesses (3 right, 6 half right, 3 wrong) and the limits are in [`x/RESULTS.md`](./x/RESULTS.md).

What it changes in this report:

- **A saved reply (sections 2 and 12).** A later version that changes the shape of a reply opens an old record with
  no word. The old message id then gives an undeclared `SchemaError`, for good, on both APIs. A state and a waiting
  message are refused at open, an announcement is marked `Unreadable`, and a reply has neither. It also has no
  migration ([`study/shape/`](./study/shape/REPORT.md), 20 tests). The study's changes were small because replies
  belong to the kernel: this is where that stops.
- **The kernel patches (section 11).** The four small patches join in one kernel with no conflict: 55 lines added,
  10 removed, type-checked ([`x/join/`](./x/join/REPORT.md)). Two old tests are wrong for the new rules.
- **A read that can fail (sections 8 and 12).** One type line lets a read fail with its declared error, and the
  kernel needs no line. It removes the hand-made `NoNote` from three hosts
  ([`x/read-fail/`](./x/read-fail/REPORT.md)).
- **The rival's migration (sections 7 and 12).** 26 lines pass the kernel's migration through. With them the two
  APIs read the same for one layout change and for two ([`x/rival-migrate/`](./x/rival-migrate/REPORT.md)).
- **Who sent a message (section 11).** A list that each receiving host adds to. The last name is true, and the
  names before it are the sending host's word ([`x/senders/`](./x/senders/REPORT.md)).
- **Outside work (section 6).** The worker as a service that a preview swaps: 2 changed lines. A preview's worker
  must stay silent and never pretend ([`x/outside-service/`](./x/outside-service/REPORT.md)). Undo leaves a result
  alone when outside facts live in a state that does not go back ([`x/undo-result/`](./x/undo-result/REPORT.md)).
- **Undo across an upgrade (section 3).** The rename breaks a held Undo in the library, not the kernel, and about
  20 lines mend it ([`x/undo-rename/`](./x/undo-rename/REPORT.md)).
- **One program hears another (section 6).** A library of 117 lines with the place saved in the hearing step. The
  host's listening shrinks from 16 lines to 6 ([`x/listen/`](./x/listen/REPORT.md)).
- **The name of a thing (section 3).** The message id plus a part number is the only id of four that survives a
  preview and a replay. The kernel must hand a step its message id: 4 lines ([`x/ids/`](./x/ids/REPORT.md)).

**How sure.** I ran every folder's tests after the merge and read every report. No second agent attacked these
rows. Each is one run of a few minutes.

**To run it.** From `lab/`: `npx vitest run findings/v1/x/ findings/v1/study/shape/ --maxWorkers=2`.

## 15. The study at four applications

**The answer.** The matched study of section 12 now has four applications and eight maintainer runs, each
application changed in both orders. All sixteen changed versions pass: the unchanged client across the switch, and
every check of the change. All eight first builds pass every hidden check. Tries to green are 10 on candidate 2
and 10 on the rival. The table, the first wrong assumptions and the limits are in
[`study/RESULTS2.md`](./study/RESULTS2.md).

What it adds to this report:

- **Two traps, one on each API, each with one cause.** On the rival: a new key in the one model and a record saved
  before it. On candidate 2: a question is declared like an input and is not one. It may not fail, and its answer
  is not cut to its schema. Each cost two tries of the eight runs.
- **The order does not explain the tries.** One extra try fell on the version done first and three on the version
  done second.
- **The host's door is one function** ([`study/door/`](./study/door/REPORT.md)). Every author wrote a host file
  for the same four jobs. One door for each API serves three applications, 258 tests. Candidate 2 has no way to
  send or ask by a name known at run time.
- **A question's schema is a type and not a check, on both APIs** ([`study/reads/`](./study/reads/REPORT.md)).
- **The one lean toward candidate 2 was mostly the rival's missing migration**
  ([`x/lean/`](./x/lean/REPORT.md)). One migration for the whole model also spares the rival a mend that candidate
  2 needed, and candidate 2 can avoid that mend only by widening its one state, at 50 changed lines against 33.

**How sure.** Sure of the outcomes: I ran every folder and replayed both failed first attempts from their commits.
Not sure the tie holds for a large change, or for people. The four maintainers of the two new applications ran on
another model than the first four.

**To run it.** From `lab/`: `npx vitest run findings/v1/study/ --maxWorkers=3`.

## 16. False answers about kept work, and the door

Four Opus workers and seven probes of mine, after the owner asked for a slower pace
([table](./x/RESULTS.md#the-second-wave-and-the-directors-probes)).

**The kernel tells a caller three false things about kept work, and a careful caller then runs the work twice.**
The test in each case is a caller that follows the kernel's own words for `StepRefused`, "Nothing of it is kept",
and sends again under a new id.

| Case                                                     | What the old id says      | The mend that was built                     | Cost of the mend                           |
| -------------------------------------------------------- | ------------------------- | ------------------------------------------- | ------------------------------------------ |
| A later version changed the reply's shape                | a defect, for good        | a named failure that says replied or failed | 17 lines, nothing at open                  |
| The same, on the joined kernel with the `outdated` patch | `StepRefused`, `outdated` | the named failure in its place              | 17 lines in, 8 out, 1 of 250 tests changes |
| The step died and a person replayed it well              | `refused: died`, for good | the old id answers with the kept replay     | 15 lines, and 385 ms a resend as built     |

The third mend shows the behavior and is no version to ship ([`x/replayed/`](./x/replayed/REPORT.md)). A fourth
case has no mend at open at all: a caller on an old copy that is taken over gets the newer version's reply
([`x/reply-ways/`](./x/reply-ways/REPORT.md)).

**The joined kernel is not ready as it stands.** Its attack found a step time kept in a value of the module, which
two processes in one host share (23 wrong reads in 6,000 steps), and a rule that each of two patches keeps alone
and both together break: a replayed message saves a time earlier than one already saved
([`x/join2/`](./x/join2/REPORT.md)).

**The door.** One function serves every study application, and upstream's `RpcServer` with its JSON can be most of
it: 61 lines of ours, one cast, the whole judge passed ([`x/door-rpc/`](./x/door-rpc/REPORT.md)). The hand-made door
I wrote first is shorter because it skips the wire, and it is wrong for a date and for a failure's field called
`message`.

**The two APIs stay tied, and each has the other's fault.** The rival stops loudly at a new key on an old record,
and candidate 2 fills a new state quietly, wrong when the value depends on old data
([`study/fill/`](./study/fill/REPORT.md)). A question's answer is checked on neither
([`study/reads/`](./study/reads/REPORT.md)).

**A competing design for the reply to the caller.** Every false answer above sits where the kernel reads a saved
reply back. Today's product has no such place: its `send` answers nothing. If an input answers nothing, the program
keeps each answer in a state family under its message id, and a caller that is not sure asks a question first, the
five stories end with the work done once ([`x/answers/`](./x/answers/REPORT.md), 11 tests). The open refuses a
changed answer shape by the state's name, a default fills it, and a step costs about 1 ms with 10,000 answers kept.
No kernel line beyond the message id. The price is a second call.

**A second agent then broke the plain form of it.** An open writes every migration as one entry of about 2 MB, so
700 kept answers of 3,000 characters stop every later version that migrates them. Kept answers can stand beside the
kernel's saved reply, in a form that reads an old answer when it is asked for, and never in its place
([`x/answers-lib/`](./x/answers-lib/REPORT.md), 83 tests). So three mends stand side by side for the engineering
chief: a named failure (17 kernel lines), a version with each reply and a migration (37), and answers kept beside
the reply (a library of 137 lines and about 11 kernel lines), which alone tells the truth after a good replay.

**The joined kernel has one more cost.** Sending the newest of 10,000 ids again takes 2 ms on the lab's kernel and
143 ms on the joined one. The saved step time makes a resend's body differ from the first send, and the kernel then
reads its inbox from the start ([`x/resend/`](./x/resend/REPORT.md)).

**The form of an announcement.** The kernel's public announcements lay the value's fields over the name. 4 changed
lines give the value its own place, and every other way in and out of a program keeps the same eight kinds of value
([`x/events-forms/`](./x/events-forms/REPORT.md)).

**The wire.** The rival's door over upstream's server is 65 lines against candidate 2's 61, but the rival's author
must write each question's argument twice ([`x/door-rpc-rival/`](./x/door-rpc-rival/REPORT.md)). Behind that door
upstream checks each answer, so the door is the place for the check
([`x/read-wire/`](./x/read-wire/REPORT.md)). A kernel call for the announcements so far is 34 lines, and its worker
found that the kernel's public announcements differ from the record for six of eight kinds of value
([`x/said/`](./x/said/REPORT.md)).

**What this cannot tell us.** The careful caller is one I wrote. Every mend is a patch on a kernel copy, run on one
small program, on candidate 2's side. The times are one busy box.

## 17. What the second window's evidence asks of a Program v1 proposal

The engineering chief owns the proposal. This is the evidence side: ten things the second window found, each with
where it was run and how sure I am. None is a product decision.

| What the evidence says                                                                                                                                                                     | Where                                                                                                                          | How sure                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| An old message id must never say "refused" for work that was kept. Today the lab's kernel does, in two cases                                                                               | [`x/named-join`](./x/named-join/REPORT.md), [`x/replayed`](./x/replayed/REPORT.md)                                             | Sure of the faults: tests, green on the first run                                        |
| There are three mends: a named failure in the kernel (17 lines), a version with each reply (37), or answers kept beside the reply by a library. A plain state in place of the reply breaks | [`x/reply-ways`](./x/reply-ways/REPORT.md), [`x/answers-lib`](./x/answers-lib/REPORT.md), [`x/answers`](./x/answers/REPORT.md) | Sure each works on its rows. Not sure which is best: they ran on different kernel copies |
| A step needs its message id, held in the process and not in the module                                                                                                                     | [`x/ids`](./x/ids/REPORT.md), [`x/join2`](./x/join2/REPORT.md)                                                                 | Sure: 16 lines, and the race is counted                                                  |
| The joined kernel needs a choice of what time a replay reads, before two of its patches ship together. One option is built: the time of the replay, 2 lines                                | [`x/join2`](./x/join2/REPORT.md), [`x/replay-time`](./x/replay-time/REPORT.md)                                                 | Sure of the break and of the built option. The choice is open                            |
| The joined kernel's saved step time makes a resend grow with the record: 143 ms for the newest of 10,000 ids                                                                               | [`x/resend`](./x/resend/REPORT.md)                                                                                             | Sure of the times. The cause is read, and no mend is built                               |
| A contract made of upstream's groups pays at the wire: the door is 61 lines. The rival must declare more                                                                                   | [`x/door-rpc`](./x/door-rpc/REPORT.md), [`x/door-rpc-rival`](./x/door-rpc-rival/REPORT.md)                                     | Fairly sure: one transport, in memory                                                    |
| A question must be able to fail, and its answer is best checked at the door                                                                                                                | [`x/read-fail`](./x/read-fail/REPORT.md), [`x/read-wire`](./x/read-wire/REPORT.md)                                             | Sure of the behavior. The place is a judgment                                            |
| A new key or state on an old record: the rival stops loudly, candidate 2 fills quietly. Neither offers both                                                                                | [`study/fill`](./study/fill/REPORT.md), [`x/lean`](./x/lean/REPORT.md)                                                         | Sure of each. Which is better for authors is not shown                                   |
| Announcements need a call with places and an end, and the public form must give the value its own place beside the name                                                                    | [`x/said`](./x/said/REPORT.md), [`x/events-forms`](./x/events-forms/REPORT.md)                                                 | Sure: both are built, and the kernel's suite is unchanged on each                        |
| The host's door and the listening are libraries. Every study author wrote the door again by hand                                                                                           | [`study/door`](./study/door/REPORT.md), [`x/listen-edit`](./x/listen-edit/REPORT.md)                                           | Sure for three applications and Notes                                                    |

**How much "all pass" is worth.** I planted 12 single faults in one study build and 8 in its changed version. The
hidden checks catch all 20. The client's script catches 10 of the 12, and the unchanged client none of the 8, since
it knows nothing of the new behavior ([`study/mutants`](./study/mutants/REPORT.md)). So a tie on the primary
measure says that neither API made a maintainer break old behavior. That the new behavior is right rests on the
hidden change checks.

**What the evidence does not say.** It does not pick between candidate 2 and the rival. The matched study is a tie
at four applications and eight maintainer runs, 10 tries each, on changes of about fifty lines
([`study/RESULTS2.md`](./study/RESULTS2.md)). Served over a wire the rival loses its lead in lines, and a copy of 27
lines gets most of it back. So a choice between them should rest on something other than these counts.

**What the study cannot see, and one probe that can.** The study's programs are all well behaved. Seven faults
planted in the guards of the two APIs' own layers fail none of its 258 one-door tests
([`study/mutants`](./study/mutants/REPORT.md)). A matched probe plants seven bugs in one program on both APIs
([`study/wrong`](./study/wrong/REPORT.md), 16 tests, two kernels). On five the two APIs act the same, and one of the
five is a question's wrong answer that both hand out as right. On two, an announcement or a saved value that does
not fit, candidate 2 refuses one caller and the rival stops the application, until 6 lines mend the rival's layer.
On the patched kernel copy no bug of the seven ends an application on either API. So the kernel's rule for a step
that dies matters more to a proposal than the choice between the two authoring APIs.

**What I would run next, in this order.** The three mends for an old id on one kernel copy and the same ten rows. The joined
kernel with the step time in the process and one chosen replay time, with the lab's whole suite mended to state the
new rules. A second transport for the door. A study change that touches a library and old saved data at once.
