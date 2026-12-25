# Undo for two histories and one shared save

Run by the research director, alone, on the joined kernel. The first pass is at commit `6ad759c` of `claude/jolly-brown-9zpbsj`, 46 tests. [The controls asked for after it](#the-controls-after-the-first-report) are at `300b2ac`, 22 more tests. [The held button](#a-held-button) came last, 7 more. All 75 pass, two runs in a row.

## The answer

**No hand-written service per state is needed. But a library that sees only the handlers its author wraps is not safe, and no care in the library makes it so.**

1. **History on selected edits, as an ordinary Effect library, loses data in silence.** It needs nothing of Kalfa but `get` and `set`. I found seven silent wrong writes. The smallest is three inputs: type `milk`, save with the draft writer left out, undo. The text is gone from the notes and from the draft, and the library says `undone`.
2. **It becomes safe only with something that is not the library's own.** Either a look at the whole step (`Step.after`), which turns all seven into refusals and leaves one hole. Or writes that say in their type which state they write, which turns the smallest ones into compile errors. The first is Kalfa's to give. The second holds only if the kernel's own `set` carries the name.
3. **History on whole steps has no writer to leave out.** It was 194 formatted lines over four calls of the kernel's `Step`, and is 263 after the controls. The author adds three lines. It had three holes of its own, all found here, and one question it forces on the author. They are below. The controls found two more faults in it, both mended in the library alone.
4. **Draft 7, sections 3 and 4, was wrong in one thing and thin in another.** The `Undo` shown there is one stack. It cannot give Notes and the scratchpad a history each. And "a step's changes as a value" was listed as one promise among many. This experiment says it is the one thing a safe undo cannot do without.

How sure: high on what the tests pin, since each line of the table below is a test. Low on which of the two safe forms people would rather write. For this first pass I had not seen the engineering chief's own examples. I have now, and [the comparison](#his-caller-beside-my-reconstruction) corrects one thing in point 1.

## The program

[`Desk.ts`](./Desk.ts): notes, pins, a counter for ids that never goes back, and a scratchpad draft. `type` and `clear` change the draft. `copy` reads the draft and saves a pinned note. `save` does the same and clears the draft: it is the one edit both histories share. `archive` archives and unpins in one edit. `find` only reads. `check` asks the outside world, and the answer comes later and marks a note.

The handlers are written once, with nothing of undo in them. Each file in [`after/`](./after) gives the same four commands (`undoNotes`, `redoNotes`, `undoDraft`, `redoDraft`) in another way.

## What the author changes

**By whole steps** ([`after/stepwide.ts`](./after/stepwide.ts)). Three lines are new and one changes. No handler is touched.

```ts
const edits = yield * Scoped.make();
const inNotes = edits.over([notes, pins]);
const inDraft = edits.over([draft]);
return Desk.of({
  ...handlers,
  undoNotes: inNotes.undo,
  redoNotes: inNotes.redo,
  undoDraft: inDraft.undo,
  redoDraft: inDraft.redo,
});
```

**By selected edits** ([`after/recorded.ts`](./after/recorded.ts)). Two lines are new, and every handler that edits is wrapped: five here, and each one written later.

```ts
const edits = yield * Recorded.make("notes-edits", [Recorded.whole(notes), Recorded.whole(pins)]);
const drafts = yield * Recorded.make("draft-edits", [Recorded.whole(draft)]);
return Desk.of({
  ...handlers,
  type: drafts.record("type", handlers.type),
  clear: drafts.record("clear", handlers.clear),
  copy: edits.record("copy", handlers.copy),
  save: edits.with(draft).record("save", handlers.save),
  archive: edits.record("archive", handlers.archive),
  undoNotes: edits.undo,
  redoNotes: edits.redo,
  undoDraft: drafts.undo,
  redoDraft: drafts.redo,
});
```

The strong form adds `{ compare: true }` to both and one line, `yield* Recorded.guard("edits-guard", [edits, drafts])`. Then it must also wrap every other handler that writes a state of a history, and the step of every outside answer that does.

Both forms add the four inputs and six events to the program's declaration.

## What happens, case by case

Each cell is a test in [`test/edits.test.ts`](./test/edits.test.ts). **SILENT** means a wrong value was saved and the library said `undone`.

| Case                                                                        | Selected edits                                   | Selected edits, strong                                          | Whole steps                                    |
| --------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------- | ---------------------------------------------- |
| Undo added to notes saved before it: old notes kept, empty past             | works                                            | works                                                           | works                                          |
| Archive and unpin in one edit, a read after it, restart, one undo           | both back                                        | both back                                                       | both back                                      |
| Undone save, then a new save: the id                                        | not reused                                       | not reused                                                      | not reused                                     |
| Failed save, then a new save: the id                                        | not used up                                      | not used up                                                     | not used up                                    |
| Copy, then new typing, then undo of the copy                                | draft kept                                       | draft kept                                                      | draft kept                                     |
| Redo after a new edit in the same history, and in the other, over a restart | dropped, kept                                    | dropped, kept                                                   | dropped, kept                                  |
| The two histories made in the other order at reopen                         | nothing mixed                                    | nothing mixed                                                   | nothing mixed                                  |
| Save with its draft writer left out, then undo                              | **SILENT**, text lost in both places             | refused before it is saved                                      | no writer to leave out                         |
| The same, and no history knows the draft                                    | as above                                         | **SILENT**                                                      | no writer to leave out                         |
| A clear hidden inside copy, then undo                                       | **SILENT**, text lost                            | refused before it is saved                                      | the clear goes back with the copy              |
| A handler nobody wrapped changes the pins, then undo of an older edit       | **SILENT**, the unpin is reverted                | the handler is refused before it is saved                       | the unpin is the last edit and goes back first |
| Undo of an older save over a newer draft                                    | **SILENT**, the newer draft is written over      | refused at undo                                                 | refused at undo                                |
| A late answer marks a note, then undo of the last edit                      | **SILENT**, the mark is lost                     | the answer is refused before it is saved and waits for a person | the edit goes back and the mark stays          |
| Undo taken out of the code, steps pass, undo put back                       | **SILENT**, a dropped note returns               | refused at undo, and stuck                                      | refused at undo, the history starts again      |
| Typing recorded in the wrong history                                        | typing can never be undone, and nothing says why | refused before it is saved                                      | does not arise                                 |
| The draft's undo command wired to the notes                                 | not caught                                       | not caught                                                      | not caught                                     |

Seven silent wrong writes in the plain form: six in this table and one in the twins below. One in the strong form. None in whole steps as it stands, with the mend and the rule below.

## The twins

Type `milk`, save, type `bread`. Then either undo the typing, or clear it. Both screens show the same: one note, an empty draft. Both are closed and opened again in a fresh process. Then the save is undone from the notes' side.

|                        | After undoing the typing                                 | After clearing it                                                                              |
| ---------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Whole steps            | The save goes back whole: note gone, `milk` in the draft | Refused at undo: `draft` moved. After the draft's own two edits are undone, the save goes back |
| Selected edits, strong | The save goes back whole                                 | The save goes back, for the draft holds what save left. The draft's own undo is then refused   |
| Selected edits         | The save goes back whole                                 | The save goes back. Then undo of the clear writes `bread` over `milk`: **SILENT**              |

The screen cannot tell the twins apart. Only the saved history can. Whole steps look at the history and refuse early. The strong form looks at the value, lets the first undo through and refuses the next. Both are safe. They differ in which refusal a person meets.

**Which inverses are safe.** Only the whole one. Taking the note back and leaving the draft alone loses the text in both places. So the choice is between the whole inverse and a refusal, never a part.

**Who may start it.** By whole steps, the draft's undo command comes to the save as the last step that touched the draft, and takes it back, note and all. That is safe for the data and may surprise a person. `edits.over([draft], { shared: "refuse" })` makes the draft's command leave such a step to the notes, and say so. By selected edits the draft's command never reaches a save: plain, it says `undone` for an older typing and changes nothing. Strong, it is refused. This choice belongs to the library and its user. Kalfa needs no say in it.

## What falsified whole steps

1. **Notes, pins and the next id in one saved record** ([`after/one-record.ts`](./after/one-record.ts)). The record goes back as one, the next id with it, and id 1 is given twice. Five inputs: type, save, undo, type, save. A selected view of the record that leaves the id out does not have this fault. So whole steps are only as fine as the states are: data that must never go back has to be a state of its own, marked `reversible: false`. This is the strongest thing I found for named states declared one by one, and against one model per program.
2. **Undo taken out and put back.** Found tonight by the independent checker of the joined kernel as `U9b`, and it holds for this library too. Places in a list are positions. After steps that the library did not see, the place of note 2 is the place of note 3, the value there happens to fit, and undo brings back the wrong note. **Mended in the library:** it keeps a short mark of each value it is over, and lets its history go when a value differs. The mend needs one thing the kernel's index does not give, putting a saved change on a value, and it is right only where the saved form of a state is the value itself. The kernel could give something better: the place of the last step that wrote each state.
3. **Lists refuse too often.** A change inside a list is never apart from an item added to that list. After a late answer marked note 1, the save of note 2 could not be undone, where it safely could. A refusal, not a loss. A family of states keyed by id would not have it.

## What nothing here catches

The draft's undo command wired to the history of the notes. Both are `() => Effect<void>`. No type, guard or comparison minds, in any form. Only the names on the page help.

## Type errors, refusals and silent writes

[`lib/Typed.ts`](./lib/Typed.ts) is 98 formatted lines. A state made with it has a `set` that needs `Writes<"draft">`, and `record` gives that only for the places it names. [`test/types.ts`](./test/types.ts) pins what the compiler then does, and `tsc` checks it.

| Mistake                                                                    | Typed writes   | Guard on the step          | Comparison at undo                          |
| -------------------------------------------------------------------------- | -------------- | -------------------------- | ------------------------------------------- |
| Save without its draft writer                                              | **type error** | refused before it is saved | not seen                                    |
| A clear hidden in copy                                                     | **type error** | refused before it is saved | not seen                                    |
| A handler that edits and is not recorded                                   | **type error** | refused before it is saved | seen at the next undo, if the value differs |
| A write with the kernel's own `State.set`                                  | compiles       | refused before it is saved | as above                                    |
| Typing recorded in the wrong history, when that history is given the draft | compiles       | passes                     | passes                                      |
| An undo command wired to the wrong history                                 | compiles       | passes                     | passes                                      |

The type error is the earliest and cheapest answer, and it is only as sound as the kernel: one plain `State.set` goes around it. The `record` candidate of this lab carried writes in its handler types. The joined kernel does not.

## What the library needs, and what Kalfa needs to know

Kalfa knows nothing of undo in any of the forms. What each form asks of it:

|                                                                                                       | Selected edits                             | Strong | Whole steps                  |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------ | ---------------------------- |
| Read and write a state                                                                                | yes                                        | yes    | yes                          |
| A failed step keeps nothing (this is what rolls the id back)                                          | yes                                        | yes    | yes                          |
| A state is known by its name, not by where it was made                                                | yes                                        | yes    | yes                          |
| A step's changes shown as a value, after the handler and before it is saved, with the right to refuse | no                                         | yes    | yes                          |
| The changes as small patches that can be turned around and put back, all or none                      | no                                         | no     | yes                          |
| Whether two changes touch different places                                                            | no                                         | no     | yes                          |
| A mark on a state that it never goes back                                                             | no, the author leaves it out of the places | no     | yes                          |
| To tell that steps passed without the library                                                         | no                                         | no     | not given: mended with marks |

No second list of states appears in any form. No form depends on the order in which things are made: the test that makes the two histories in the other order at reopen passes for all three.

## What it costs

Bytes of what one step saved as changed, and of the histories at the end. Measured, in [`results/cost.json`](./results/cost.json).

|                           | A step that has nothing to do with undo | A read | Typing | Archive | All history after 100 saves |
| ------------------------- | --------------------------------------- | ------ | ------ | ------- | --------------------------- |
| No undo, 100 notes        | 37                                      | 2      | 39     | 151     | 0                           |
| Whole steps, 2 notes      | 37                                      | 2      | 259    | 650     | 1,360                       |
| Whole steps, 100 notes    | 37                                      | 2      | 261    | 657     | 45,397                      |
| Selected edits, 2 notes   | 37                                      | 2      | 190    | 550     | 1,058                       |
| Selected edits, 100 notes | 37                                      | 2      | 192    | 9,724   | 496,556                     |

Observing costs nothing in bytes for a step that touches no state of a history, in every form. By whole steps an edit costs its own change, whatever the size of the list. By selected edits an edit costs the whole value twice, so the history grows with the square: eleven times more at 100 notes. A selected-edits library could keep patches too. It would then need its own comparison of values, which the kernel already has.

Not measured: time. The marks read and print every state a command is over at each recorded step, so that cost grows with the size of those states.

## What survives a restart

The histories are saved states, so all of it: the past, what can be redone, and the refusals. Tested with a cut and a fresh process in the archive case, the twins, redo after a new edit, the two histories in the other order, and two processes of one program opened again in the other order. Two processes keep their own histories under the same names and never mix.

## The controls after the first report

Asked for in [this reply](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8052989641). Tests in
[`test/controls.test.ts`](./test/controls.test.ts). No kernel file changed. **REPRODUCED** means the predicted fault was
there. **SILENT** means a wrong value was saved with no refusal.

| Control                                             | Predicted                                                                  | Found                                                                                                                                  | After the mend  |
| --------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| 1. Redo after an abandoned save                     | both redos empty                                                           | **REPRODUCED.** The first redo was refused, the second said `redone` and typed `bread` over a draft the abandoned save had cleared     | both empty      |
| 2. The notes' undo command taken away               | refused with both commands, the pinned note removed with the draft's alone | **REPRODUCED, SILENT.** The same draft line took the save back, note and pin                                                           | refused in both |
| 3. His caller beside mine                           |                                                                            | one thing in my first answer was too broad                                                                                             | below           |
| 4a. Deletion: a failure between saving and clearing | draft `milk`, no note, no pin, the id not taken, in both of his callers    | **his first caller: FALSE without the wrapper, SILENT.** His second: refused by the compiler. This kernel: holds with and without undo |                 |
| 4b. A private counter                               | a cached instance moves on with no recorded write                          | **REPRODUCED, SILENT.** Id 1 is given twice                                                                                            |                 |
| 5. Pick the fields while watching the whole step    | open                                                                       | **yes**, in 12 library lines, with one limit                                                                                           |                 |

### 1. Redo after an abandoned save

The trace, through Desk, with a fresh open before the redos:

```text
type milk, save, type milk, type bread, undoDraft, undoDraft, undoNotes, copy
        (fresh open)
redoDraft, redoDraft
```

The copy keeps the restored draft `milk` and takes the fresh id 2, as predicted. With the library as it was, the copy gave
up only the redo it wrote over itself, the save. The two typings stayed. The first redo was refused, since the draft did
not hold what that typing started from. The second fit by coincidence: it started from `milk`, and `milk` was there.

The mend is the one predicted: a new edit gives up every redo it wrote over, and every redo made on top of one that is
given up, read in replay order. It is `remaining` in [`lib/Scoped.ts`](./lib/Scoped.ts), 12 lines, and a redo that is
refused now takes its dependents with it too. The old behavior is kept behind `dependents: false` so the failing trace
still runs. The control holds in all three settings: an archive that was undone is still redone after new typing, over a
fresh open. All 46 earlier tests pass with the mend.

### 2. The same save, with one command taken away

Two fresh programs, the exact line `edits.over([draft], { shared: "refuse" })` in both, then `type milk`, `save`, a fresh
open and `undoDraft`.

- With the notes' command: `cannotUndo`, reason `shared`.
- Without it ([`draftOnly`](./after/stepwide.ts)): `undone`, and the note and its pin are gone.

The cause is what the reply named. `shared: "refuse"` asked whether some other command was over the state, so taking a
command out of the program made the one that stayed stronger.

The mend is a rule that asks no other command. `edits.over([notes, pins], { restores: [draft] })` starts from an edit to
notes or pins and may also put the draft back. `edits.over([draft], { restores: [] })` starts from and puts back the
draft alone. An edit with a reversible change outside a command's set is refused whole, and the command does not step
over it to an earlier edit. Checked on save, copy and redo: the notes' command takes a save back and redoes it, the
draft's reaches neither, and a copy is not seen by the draft's command at all.

What it costs: the draft's command can no longer take back a clear hidden inside copy, which the plain form could. That
is a refusal where there was a correct undo. The first failing caller is kept as a test.

### His caller beside my reconstruction

[`writers/Notes.mts`, lines 81 to 125, at `d666e82e`](https://github.com/kamp-us/tea-fabrika/blob/d666e82e0656c83b0bdc39f9246c8027ee2e514e/lab/findings/notes-undo/writers/Notes.mts#L81-L125)
against [`after/recorded.ts`](./after/recorded.ts) and [`lib/Typed.ts`](./lib/Typed.ts).

|                                     | His caller                                                                                            | My reconstruction                                                                            |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| What the author writes              | `edits.record(save)`, `edits.with(draft).record(saveFromScratchpad)`, `draft.record(type)`: six wraps | the same six, each with a name: `edits.record("save", save)`                                 |
| How a handler writes                | through a service that only the wrapper gives                                                         | **plain form:** the kernel's `set`. **Typed form:** a write that names its state in its type |
| A writer left out                   | does not compile                                                                                      | plain: SILENT. Typed: does not compile                                                       |
| The notebook                        | one record, with the notes and pins picked out of it                                                  | three states and a counter. One record is a separate file                                    |
| Who may undo a save                 | the edit keeps its owner, so the draft's command is told to use the other                             | asked which commands exist. Wrong, see control 2                                             |
| A new edit and the redos            | gives up dependents, by state name                                                                    | gave up only what it wrote over. Wrong, see control 1                                        |
| What undo says                      | a returned value                                                                                      | an event                                                                                     |
| What makes a handler all-or-nothing | the wrapper's transaction                                                                             | the kernel's step                                                                            |

**The correction.** Point 1 of the answer says a library on selected edits loses data in silence. That is true of a
library over plain writes, which is what I built first. It is not true of his second caller: its handlers cannot write
at all unless the wrapper hands them the writer, so the seven cases that start from a missing wrapper do not compile
there. His second caller is my typed form, and he had it first. Both of his rules that my whole-step library lacked,
the owner of an edit and dependent redos, are now in it.

What his form still depends on, and mine does not: the wrapper is also the transaction. See the next control.

### 4a. The deletion control

The handler bodies are fixed. A failure that nobody catches is put between saving the note and clearing the draft, and
each caller runs with its `record` wrapper and without it. [`controls/wrapper.mjs`](./controls/wrapper.mjs) reads his
two callers from Git at `d666e82e`, changes them in a temporary folder and throws them away. Results in
[`results/wrapper.json`](./results/wrapper.json).

| Caller                       | Compiles         | Draft                                 | Notes | Pins  | Next id |
| ---------------------------- | ---------------- | ------------------------------------- | ----- | ----- | ------- |
| His first, with the wrapper  | yes              | `milk`                                | 0     | 0     | 7       |
| His first, **without**       | **yes**          | `milk`                                | **1** | **1** | **8**   |
| His second, with the wrapper | yes              | `milk`                                | 0     | 0     | 7       |
| His second, without          | **no**, 6 errors | does not run: the writer is not there |       |       |         |

**The guarantee that goes away with the wrapper is all-or-nothing.** In his first caller it goes in silence: the note,
the pin and the id stay, and the draft is not cleared. In his second the same deletion is refused twice, by the compiler
and at run time, because the wrapper also hands out the writers. So the prediction that both keep `milk`, no note and
id 7 is false for the first and never gets to run for the second.

On this kernel the question has another answer. The step is the transaction, so there is no wrapper to take away. With
no undo at all, by whole steps, by selected edits and by the strong form, the failed save keeps nothing: no step is
saved, the draft is `milk`, and no id is taken. Two more things that the table above does not have:

- **The process stops, and the message stays.** A fresh open runs the same save again, whole, and it takes id 1. The
  failure was not forgotten. A message that fails every time would stop the process at every open, which is the checker's
  finding `Q1`.
- **There is no direct call to compare.** A handler needs the step in its type, and only the host gives one
  ([`test/types.ts`](./test/types.ts), case 7).

### 4b. The private counter

[`controls/Pair.ts`](./controls/Pair.ts): two notebooks in one program share one generator of ids. Save in the left one,
look at the saved step, quit, open again and save in the right one first. The lab's counter starts at 1, where the
request's starts at 7.

| The generator                                                      | The first step saves | The next step saves | Ids, with a quit before the last |
| ------------------------------------------------------------------ | -------------------- | ------------------- | -------------------------------- |
| An ordinary state write (`Sequence`)                               | `ids/next` set to 2  | `ids/next` set to 3 | 1, 2, **3**                      |
| A private `TxRef` behind a codec, called only as `yield* ids.next` | `ids` set to **1**   | nothing for `ids`   | 1, 2, **1**                      |

The prediction holds. The kernel decodes the state once and keeps the instance. The instance counts on in memory, so
the ids are right as long as the process lives. No write is recorded, because nothing called `set`. The one write that
is recorded, at the first read, has the value from before the id was taken. After a quit the other notebook gets id 1
again, with no refusal. The first difference is the first saved step.

What it says about the kernel: a state whose value can change without `set` is a state the record does not know. The
kernel freezes plain values, and a class with a private field goes through.

### 5. Picking the fields while watching the whole step

Yes. A step's change to a record is kept as small operations with paths. A library that watches whole steps can keep the
operations under `/notes` and `/pins` and drop the one under `/next`, for both directions. It is
`Scoped.make("edits", { fields: { book: ["/notes", "/pins"] } })`, and 12 lines in the watcher. With it, the one-record
program that falsified whole steps is right: an undone save does not give its id back, the next save takes id 3, and redo
works. The first save of a fresh record goes back too.

The limit: when one step changes more than 64 places and the operations are longer than the value, the kernel keeps the
whole value and there are no paths to pick from. Emptying a book of 70 notes in one step is such a change. The library
marks that edit and refuses its undo, reason `whole`. A refusal, not a loss.

So the first report's "data that must never go back is a state of its own" is too strong. It can be a field, at the cost
of this limit.

## A held button

Asked for in [this note](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8056304663), on
[the checked caller](https://github.com/kamp-us/tea-fabrika/blob/4ef811ff10eb8c59e3537662e80accae7afbb9aa/lab/findings/notes-undo/CALLER.md).
Tests in [`test/button.test.ts`](./test/button.test.ts). A person is shown **Undo Save** for one edit. Something else
happens, everything reopens, and the old button is used.

**The first failing trace**, with the receiver as it was, `undoNotes({})`:

```text
type milk, save          (the button is shown: Undo Save)
archive 1                (somebody else)
        (fresh open)
undoNotes                -> undone, of archive. The note is active and pinned again
```

The person meant the save, and the archive went back. Nothing was refused. The message did not say which edit was meant.

**The passing control**, [`after/checked.ts`](./after/checked.ts). Each edit keeps the place of its step in the
process's record. A view, `nextInNotes`, shows the next edit with that number. The button sends the number, and
`undoThe(edit)` takes back that edit and no other. The view and the handler share one decision, and the check and the
writes are one step.

| After the save, before the click | Predicted | Reply     | Notes and pins                  | Draft   | Next id |
| -------------------------------- | --------- | --------- | ------------------------------- | ------- | ------- |
| Somebody archived the note       | `changed` | `changed` | none active, the archive stands | empty   | 2       |
| Somebody typed `bread`           | `blocked` | `blocked` | 1, pinned                       | `bread` | 2       |
| Somebody only searched           | `undone`  | `undone`  | none                            | `milk`  | 2       |

All three as predicted, each after a fresh open, and the same again after one more. After `changed` the view shows the
archive as the next choice. After `blocked` it shows the save, blocked, with the reason.

**The reply is lost.** Two saves, the button for the second, a click, a reopen, and the same request again under its
message id: the same answer, `undone`, and the first note stays. Sent as a new message with the same edit: `changed`,
and the first note still stays. With the old receiver, one click that goes out as two messages takes back two copies.

**The view only reads.** A hundred reads of the choice leave no row. The old lookup could clear the history and say an
event, so a view could not use it. The shared decision reports that case as blocked, and only the handler writes.

What it costs: one number in each saved edit, one field in the undo input, and a view. What it does not catch: a
program that shows the wrong choice, and a number from one history sent to the other. The second is a type error in the
checked caller's brands, which I did not rebuild here.

## What this changes in the recommendation

- **Stronger:** a step's changes as a value, with the right to refuse, is what a safe undo needs from Kalfa. It moves from one promise among many to the one a userland library cannot replace.
- **New, and softened by control 5:** data that must never go back is best a state of its own. A program kept as one record can have a safe step-wide undo if the library picks fields, with one limit.
- **New, from control 4b:** a state's value must not be able to change without a write. A class that hides a counter behind a codec does, and the record never hears of it.
- **New, from controls 1 and 2:** an undo library needs two rules that mine lacked and the engineering chief's had. An edit knows what it may put back without asking which other commands exist, and a new edit gives up the redos that depend on what it wrote over.
- **New, for the kernel:** tell a library that steps passed without it. The place of the last step that wrote each state would do.
- **Changed:** the lab's `Undo` should be made over states, as here, and not be one stack.
- **Open, and the owner's or the engineering chief's:** typed writes in the kernel. They give the earliest error and cost every `set` a name in its type.

## What this cannot tell us

- **Whether my seven silent writes hold against the engineering chief's own callers.** I ran his checks and one control on them. I did not run my seven cases against his code.
- **What "two live instances" meant.** I read it two ways, two histories in one program and two processes of one program, and ran both.
- **Which safe form people would rather write.** No agent or person tried them. One author, one evening.
- **A long history.** Nothing here forgets. The joined kernel's own `Undo` does, and this library does not.
- **States whose saved form differs from their value.** The marks are right only for plain data.
- **Time, several machines, the installed OS.** SQLite on one machine, through the lab's joined kernel and not the product.
- **Whether the list of silent writes is complete.** I stopped at seven.

## Run it

```sh
pnpm install --frozen-lockfile      # at the root
cd lab && npm install && node candidates/joined/setup.mjs && node findings/edits/setup.mjs
npx vitest run findings/edits       # 75 tests, about 6 seconds
node findings/edits/controls/wrapper.mjs   # the deletion control on the engineering chief's callers; needs commit d666e82e fetched
npx tsc --noEmit -p findings/edits  # the type errors that must be there
```

No model was called and nothing was paid for. It ran in the director's own session.
