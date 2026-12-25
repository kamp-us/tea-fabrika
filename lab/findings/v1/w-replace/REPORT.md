# Can a program be replaced under candidate 2's contract?

**Yes for the code, with a price list. No for the held Undo button. And the contract itself is not guarded at all.**

- **A second code for the same contract can take over the same record**, and a caller that sends its old lines again
  gets its first answers and no new step. It must speak of every saved thing of the first code. Silence is refused at
  open, with a text that names each state and library. (`trace.test.ts`)
- **The held Undo button does not live through a change of state layout.** It answers `changed` (Undo kept) or
  `blocked` (Undo retired). It fails safe: nothing is undone wrongly. (`trace.test.ts`)
- **The kernel checks saved states at open. It checks nothing of the contract.** Of nine contract moves, none was
  refused at open. Five leave old answers on record that a replay can no longer read, and the caller gets a defect, not
  a typed failure. (`contract.test.ts`)
- **One wrong answer with no error was found:** a fold added to a record that already has data says it is fresh, so
  `find` answers `[]` for a word that is there, until the next step. (`library.test.ts`)
- **fabsh cannot say a read.** `@mine find --word milk` reads as a typed input. Every other spelling is a fault.
  (`fabsh.test.ts`)

Run from `lab/`: `npx vitest run findings/v1/w-replace/` (38 tests pass) and `npx tsc --noEmit -p findings/v1` (clean).
The hypotheses were written first, in [`LOG.md`](./LOG.md).

## 1. The same trace, the code replaced

The caller is four fixed fabsh lines (two saves, an archive, an undo), read with the earlier experiment's reader. A
line's place is its message id. The archive's reply is lost, the copy is killed, the record is opened with other code,
and the line is sent again. The second code ([`notes2.ts`](./notes2.ts)) keeps one state `book` with archived notes
apart. The contract is `Notes` of `candidate2/pages.ts`, imported and not changed.

| What the second code does about the first one's saved things | Open                                                           | Lost line sent again                       | Held button   | What the caller sees after                       |
| ------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------ | ------------- | ------------------------------------------------ |
| Control: no replacement                                      | opens                                                          | first answer, no new step                  | `undone`      | notes 1 and 2, `find` follows the undo           |
| Says nothing                                                 | **refused**, naming `notes`, `Fold.make("audit")` and the rest |                                            |               |                                                  |
| `State.retire` for `notes` and all three libraries           | opens                                                          | first answer, no new step                  | `blocked`     | **no notes at all, and no word about it**        |
| Migrates `notes` into `book`, retires the libraries          | opens                                                          | first answer, no new step                  | `blocked`     | note 2 active, trail empty                       |
| Migrates `notes`, keeps Undo and both folds over `book`      | opens                                                          | first answer, no new step                  | **`changed`** | note 2 active; old trail lines still say `notes` |
| The same, opened three times                                 | opens                                                          | first answers each time, 3 steps each time |               |                                                  |
| Back to the first code after the second ran                  | **refused**: `"notes" is an old name of "book"`                |                                            |               |                                                  |

What the second code must do, as the tests show it:

- **Saved states:** one line for each. `renamedFrom` with a migration keeps the data. `State.retire` drops it, and the
  kernel takes that at its word. A state that splits in two has no word: this test put both halves in one state.
- **The Undo history:** it can be kept (same library, same name, over the new state) or retired. Kept, its old acts
  hold patches of the old layout, and they answer `changed`. No test here found a way to make an old act work again.
- **The folds' states:** keep or retire, each by name. Kept, the old trail still names the old state (`notes`), so a
  state's name leaks through an output of the contract.
- **The held button:** nothing can be done. It is dead after a layout change, and it says so with a word of the
  contract.
- **The caller's old line `@mine undo`** does not fit candidate 2 at all: `undo` wants the `edit` of a button, which
  only a read of `nextUndo` gives. Sent without it, the caller gets a defect (a schema issue), not a typed failure.

The swap is one way. The first code cannot open the record again.

## 2. A read from fabsh

The product's reader (`read(source, "prompt")`), unchanged, on each spelling:

| Line                                                                                      | The reader says             |
| ----------------------------------------------------------------------------------------- | --------------------------- |
| `@mine save --text "buy milk"` (control)                                                  | input                       |
| `@mine: saved -> @today.heard { id: id }` (control)                                       | edge                        |
| `@mine find --word milk`                                                                  | **input**                   |
| `@mine.active`, `@mine.find --word milk`                                                  | fault: name, expected actor |
| `... -> @today.look { notes: @mine.active }` and three spellings with `@mine.find`        | fault: name, expected field |
| `@mine find --word milk as hits`, `@mine find --word milk -> @today.heard { hits: hits }` | fault: trailing text        |
| `@mine undo --edit @mine.nextUndo`                                                        | fault: name, expected value |

So the caller's lines cannot say a read, with or without a payload, and cannot hand a read's answer to the next line.
The one line that reads is in the shape of an input. Sent to candidate 2 as an input it is a defect, since `find` is no
input. The smallest honest ways, in order of cost:

1. **No grammar change: the host looks the word up.** `@mine find --word milk` stays an input line, and the host sees
   in the declaration that `find` is a read and runs it with no step. This works only while no name is both an input
   and a read (true for Notes, tested). Cost: the line no longer tells a reader whether it leaves a record.
2. **An input after all.** `find` moves to `inputs`. Each look-up is then a step on record, with a message id.
3. **A new line or a value form** (`@mine.find --word milk` as a value in a field). This is what the button needs:
   `@mine undo --edit <the button>` has no spelling today. Not built here.

What is missing in every case: a place for the answer to go. fabsh has no line that names an answer.

## 3. The contract moves

A record written under the old contract ([`pad.ts`](./pad.ts): `add`, `undo`, the read `count`) is opened with the new
one. The old caller sends `m1`, `m2`, `m3` again and then new lines.

| Move                                           | Refused at open?     | Old message ids sent again                | New sends, seen by the old caller                     | Kind                      |
| ---------------------------------------------- | -------------------- | ----------------------------------------- | ----------------------------------------------------- | ------------------------- |
| Control                                        | no                   | first answers, no step                    | fit                                                   | holds                     |
| (a) input gets an optional field               | no                   | first answers                             | fit                                                   | holds                     |
| (a2) input gets a required field               | no                   | **defect** (schema issue)                 | **defect**                                            | loud, late                |
| (b) answer gets a required field               | no                   | **defect** (`Missing key`)                | new answers fit the old schema                        | old record no longer fits |
| (b2) the same with a decoding default          | no                   | first answers, with the default filled in | fit                                                   | holds                     |
| (c) a failure is added                         | no                   | first answers                             | a typed failure `Full` the old caller has no type for | **silent**                |
| (c2) a failure is removed, one is on record    | no                   | **defect** (`Expected "Unanswerable"`)    | fit                                                   | old record no longer fits |
| (d) the library's input answers a fourth word  | no                   | first answers                             | `gone` **does not fit** the old schema                | **silent**                |
| (d2) it loses a word that is on record         | no                   | **defect**                                | fit                                                   | old record no longer fits |
| (d3) an output gets a field                    | nothing is on record |                                           | the old schema reads past the field                   | holds                     |
| (e) an input is removed                        | no                   | **defect `{}`**                           | **defect `{}`**                                       | loud, with no text        |
| (f) a read is added                            | no                   | first answers                             | fit                                                   | holds                     |
| (f2) a read becomes an input                   | no                   | first answers                             | the old read: **`TypeError: read is not a function`** | loud, with no text        |
| (f3) an input becomes a read, one is on record | no                   | (sent again as an input: defect `{}`)     | the read works                                        | old record no longer fits |

- **Refused at open: none.** The `opened` row keeps `args, changes, cursor, libraries, owner, program, renamed,
  versions`. Nothing of the inputs, the answers or the failures is there to check against. (The kernel does refuse a
  message that WAITS unread, `Process.ts` line 428. That case was not built here.)
- **Let through with old answers that no longer fit:** (a2), (b), (c2), (d2), (f3). The replay dies. It does not run
  the step again, so nothing is done twice.
- **Silent:** (c) and (d). The record is fine and the new answer is a value the old caller cannot read.
- A library's contract moves by an import. (d) and (d2) need no changed line on the program's page.

## 4. The library moves

| Change                                                          | Open                                                                                             | Test              |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------- |
| Control: same version                                           | opens                                                                                            | `library.test.ts` |
| A new required field in a history act                           | **refused**: `Missing key at [0]["at"]`, with the advice to write a migration                    | same              |
| A new optional field (as Undo's `asked` and `id` in question 8) | opens                                                                                            | same              |
| A required field with a migration inside the library            | opens, and the program's page did not change                                                     | same              |
| Back to the old library after the migration                     | **refused**: `is of version 1, and this code knows 0 ... this is for the author of that library` | same              |
| A fold's value schema changes                                   | **refused**, and the advice (`migrations` in its options) has no place in `Fold.make`            | same              |
| The fold retired and made under a new name                      | opens; its value starts from nothing and is right after the next step                            | same              |
| **A fold added to a record that has data**                      | opens; `find("milk")` says `[]`, then `[1]` after any step                                       | same              |

The last row is a real fault in `Fold.ts`: `fresh` is true when the fold has no marks yet. A fold could instead count
"no mark" as not fresh. A fold's value can always be thrown away, since it is made from the states it is over, yet the
kernel treats it as data to be migrated.

## 5. Two programs, one contract

- **Yes at run time.** One caller function gets the same answers from the first and the second code of Notes, and
  from two programs of two names (`pad`, `jotter`) made from one contract.
- **Yes in the types, by upstream alone.** [`types.ts`](./types.ts) has `AnyNotebook`, typed from the contract's
  `RpcGroup` with `Rpc.Payload` and `Rpc.Success`. A wrong input name and a wrong payload do not compile.
- **But not through `Process`.** The stand-in erases the program's type: `paper.send("shred", {})` compiles.
- **And not on one record.** The program's name is saved. A program of another name is refused (`p is a process of
  "pad", and not of "jotter"`). The kernel has `renamedFrom` for this, and candidate 2's `Program.make` does not pass
  it on, so the refusal stands even when the new program says the old name.

## What this cannot tell us

- The caller here is Notes alone. The earlier trace with Watch, Brief and a join was not repeated on candidate 2.
- No real fabsh ran. The reader read the lines, and the sends were made by hand.
- Undo itself was not versioned: `Scoped.ts` could not be changed from this folder, so a small history library stands
  in. An old button against an older Undo was not tested.
- Middleware (`guards.ts`) was tested only as "a failure is added". A guard with its own saved state was not.
- A message that waits unread across a contract change was not built. Neither was a command's answer that waits.
- A defect is what these tests saw at the kit's edge. A real host may turn it into something else.
- Whether a contract should be saved at open, so that the kernel can refuse these moves, is a design call. The tests
  only show that today nothing is.
- Two copies of different code on one record at the same time were not tried.
