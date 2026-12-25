# Undo for two histories and one shared save

Run by the research director, alone, on the joined kernel. Sources at commit `6ad759c` of `claude/jolly-brown-9zpbsj`. 46 tests, all pass, three runs in a row.

## The answer

**No hand-written service per state is needed. But a library that sees only the handlers its author wraps is not safe, and no care in the library makes it so.**

1. **History on selected edits, as an ordinary Effect library, loses data in silence.** It needs nothing of Kalfa but `get` and `set`. I found seven silent wrong writes. The smallest is three inputs: type `milk`, save with the draft writer left out, undo. The text is gone from the notes and from the draft, and the library says `undone`.
2. **It becomes safe only with something that is not the library's own.** Either a look at the whole step (`Step.after`), which turns all seven into refusals and leaves one hole. Or writes that say in their type which state they write, which turns the smallest ones into compile errors. The first is Kalfa's to give. The second holds only if the kernel's own `set` carries the name.
3. **History on whole steps has no writer to leave out.** It is 194 formatted lines over four calls of the kernel's `Step`, and the author adds three lines. It had three holes of its own, all found here, and one question it forces on the author. They are below.
4. **Draft 7, sections 3 and 4, was wrong in one thing and thin in another.** The `Undo` shown there is one stack. It cannot give Notes and the scratchpad a history each. And "a step's changes as a value" was listed as one promise among many. This experiment says it is the one thing a safe undo cannot do without.

How sure: high on what the tests pin, since each line of the table below is a test. Low on which of the two safe forms people would rather write. I did not see the engineering chief's own examples, so my reading of his control may not be his.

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

## What this changes in the recommendation

- **Stronger:** a step's changes as a value, with the right to refuse, is what a safe undo needs from Kalfa. It moves from one promise among many to the one a userland library cannot replace.
- **New:** data that must never go back is a state of its own. A program kept as one record cannot have a safe step-wide undo.
- **New, for the kernel:** tell a library that steps passed without it. The place of the last step that wrote each state would do.
- **Changed:** the lab's `Undo` should be made over states, as here, and not be one stack.
- **Open, and the owner's or the engineering chief's:** typed writes in the kernel. They give the earliest error and cost every `set` a name in its type.

## What this cannot tell us

- **Whether my control is the engineering chief's.** I built `edits.record(copy)` and `edits.with(draft).record(save)` from two lines of his note. His examples are kept apart, and I have not seen them.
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
npx vitest run findings/edits       # 46 tests, about 6 seconds
npx tsc --noEmit -p findings/edits  # the type errors that must be there
```

No model was called and nothing was paid for. It ran in the director's own session.
