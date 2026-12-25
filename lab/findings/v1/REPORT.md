# Program v1: the evidence, question by question

**In short, so far.** The author API and the checked Undo make one complete Notes page with no cast. Four things in
it are compromises, and three parts are missing from the kernel. An answer that cannot be saved has one recovery that
keeps the notebook open and loses nothing (`refuse`). An edit named by its place alone takes back another notebook's
edit; a longer name stops that. Three libraries that do not know each other give the same record in any order, and
there are five ways one of them hurts the page or itself.

These are research candidates, not product decisions. Each hypothesis was written in [`LOG.md`](./LOG.md) before its
run. Everything here runs: `node findings/v1/setup.mjs`, then `npx vitest run findings/v1/` and
`npx tsc --noEmit -p findings/v1` from `lab/`. 47 tests pass, 132 with the two folders this one builds on.

| Question                          | File                                               | Tests                                             |
| --------------------------------- | -------------------------------------------------- | ------------------------------------------------- |
| 1. One complete Notes program     | [`Notes.ts`](./Notes.ts), [`types.ts`](./types.ts) | [`notes.test.ts`](./test/notes.test.ts), 3        |
| 2. An answer that cannot be saved | [`Flawed.ts`](./Flawed.ts)                         | [`recover.test.ts`](./test/recover.test.ts), 6    |
| 3. The name of a captured edit    | [`../edits/lib/Scoped.ts`](../edits/lib/Scoped.ts) | [`identity.test.ts`](./test/identity.test.ts), 18 |
| 4. Three libraries                | [`Shelf.ts`](./Shelf.ts), [`lib/`](./lib/)         | [`shelf.test.ts`](./test/shelf.test.ts), 23       |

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
