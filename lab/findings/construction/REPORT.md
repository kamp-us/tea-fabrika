# Can construction carry the names of a program's states?

Branch `claude/lab-x-construction`, folder `lab/findings/construction/`, 25 December.

## Answer

**No, a second list of states is not necessary, for any of the three checks.** If a program's states are made while the
program is constructed, the kernel knows every name before the first step, and each name is written once.

```ts
export const NotesLayer = Notes.toLayer(Effect.gen(function*() {
  const notes = yield* State.make("notes", Schema.Array(Note).pipe(Schema.withConstructorDefault(Effect.succeed([]))))
  const ids = yield* Sequence.make("note-ids")   // makes its own private state
  const undo = yield* Undo.make()                // makes its own private state
  return undo.around({ save, find, archive })    // the handlers, which use the three values above
}))
```

This is how a `Ref` is made inside a `Layer.effect`. The handle that `State.make` returns is the only way to the value, so
a state cannot be used without the kernel having been told of it.

**There is one condition, and it is the whole choice: the declaration moves.** Today a state is declared beside the program, at the
top of the file. A state declared there, tied to nothing, and used inside a handler cannot be seen by the kernel until a step touches it. I found
no way round that. So the choice is between a list and a move (or a tie to the program, way 5 below, which I like less):

| Check at the start                            | States beside the program, no list                    | With a list (`uses`)          | States made in construction |
| --------------------------------------------- | ----------------------------------------------------- | ----------------------------- | --------------------------- |
| Two states with one name                      | late, and two lives can share the value               | yes                           | **yes**                     |
| A saved name that nobody has (a rename)       | no: it reads as fresh, in silence                     | yes                           | **yes**                     |
| Saved data this code would drop               | at the first touch, still before any write            | yes                           | **yes**                     |
| Can the author forget to say a name?          |                                                       | yes, and it does not compile  | **no, there is nothing to forget** |

**Only the second check truly needs all names at the start.** The third needs a strict read before the first write and no names at all, so
today's product could have it with no change to the author's page. The first can also be had by saving each name's owner with it.

**What it means for decision 1825.** Its main rule stands: named states, each declared once, and no list of what a program keeps. So do
events that are emitted and one active writer, which are both in this prototype. Two of its consequences change: a state is made
inside construction and not beside it, and it no longer shows on the program's type. A person should decide whether that counts as
a change of the decision. I think it is a note on it, and a list would be a reversal.

**How sure.** That it can be done: very sure, it runs. That a state tied to nothing cannot get the second check: sure, since
one test shows two histories that differ and look the same to the kernel (way 9 below). That authors will find it as easy as today's
form: not tested.

**What I recommend:** drop `uses: [...]` from the draft's recommendation 6 and keep its three refusals. Make states in construction. Why:
it gives the same refusals, and there is no list to keep in step with the code. It costs a move of 23 declarations in 15 files
(counted by text search in the packs, `kalfa/os`, `kalfa/agents` and `kalfa/fabsh`, tests left out), and `Program.implement` must take
an effect that builds the handlers. Fairly sure.

## The five examples

Each is one test file in `examples/`. Run them with the commands at the end.

**1. Undo restores its private history with `effect` alone** (`1-private-history.test.ts`). `lib/UndoHistory.ts` is the library's schema and
its moves, 23 lines of code, and it imports only `effect`. Undo and redo go on from saved bytes, and two copies with the same notes undo
differently. What Kalfa still has to supply, each seen by its lack:

- **One write for both.** With the notes and the history in two writes, a stop between them makes undo take back the wrong step (last test).
- **What the step changed,** in states the library does not own. In this example the program hands it over by hand.
- **The right to write it back** into those states.
- The bytes at the right time: before the first step, and from the newest owner only.

**2. Renaming** (`2-rename.test.ts`).

- `const notes` to `const cards`: the saved rows are equal, and each version opens what the other saved.
- The saved name, with nothing said: refused before the first write. The file is unchanged, **a copy that is running goes on**, and the old
  code opens the data again and undoes twice.
- With `renamedFrom: ["notes"]`: notes and history are kept. The case from the agent experiment (open old notes, save one, press undo)
  gives back the two old notes. Redo works after another reopen.
- The rename is saved. So the option can be deleted later, the old history still reads, and old code is refused with the reason.
- A library's private name can only be renamed through the library. `Sequence` takes `renamedFrom` and passes it on. A library that has no
  such option gives a refusal, never a loss.

**After a rename is on record, the old code cannot open the process.** That is on purpose, and it means a rename has no way back
except another rename.

**3. Fresh is not saved** (`3-fresh-or-saved.test.ts`). `withConstructorDefault` says what a fresh process starts with. `State.make` does not compile
without it, and a decoding default does not count. Where mixing them goes wrong:

| Mixed up                                                        | What happens                                                                 |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| A decoding default used as the fresh value                      | saved data that lost the field reads as new, and an id is given twice        |
| A constructor default for a field that is new                   | fresh processes work, and every old one is refused. Loud, but tests on fresh data pass |
| A decoding default that is not a constant                       | each open reads another value                                                |
| The fresh value worked out at each open, and not saved          | new code with another default changes a process that is already running       |

The last one is how the ledger candidate works, and the test shows it jump from 1 to 100. Here the fresh values are made once and saved
with the first open. From then on only decoding applies. A state for each key (a family) is the exception: its keys are
not known at the start, so its fresh value is worked out until its first write.

**4. A library with private undo, and no list** (`4-construction.test.ts`). `programs/Notes.ts` names no state of its libraries, and all three names
are on record at the first open. Each check has a test that it stops the start with nothing written. Also there:

- A library that was taken out is refused by its private name, until the program says `State.retire("@kalfa/undo/stacks")`.
- A state made only behind an `if` is refused on the starts that skip it. A false alarm, but loud, and nothing is lost.
- A state made inside a handler does not compile where the program is started. Forced past the compiler, it is a defect.

**5. A fresh process has its own history** (`5-own-history.test.ts`). Two processes side by side from one program value, and one made after
another has run, share no history and no counter.

## The ways I tried

In `examples/4-ways.test.ts` unless named. Way 1 runs on the ledger candidate's real kernel. Ways 2 to 9 are small models of a
few lines, enough to show the reason and no more.

| Way                                                        | Result                    | Smallest case, or the price                                                                                      |
| ---------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **States made in construction** (`4-construction.test.ts`) | **works**                 | the prices are in the next section                                                                               |
| 1. States beside the program, nothing more                 | cannot                    | two handlers with two states named `count`: use one, restart, use the other, and it counts on from the first     |
| 2. Run each handler once with a stub                       | cannot                    | `if (text.startsWith("#")) touch("tags")`: the stub run never sees `tags`, and good data is refused              |
| 3. The types alone                                         | works at a price          | the compiler has the names and the running program has none. It can force you to write the list, and no more. Two libraries with one name and one value type are one type, so it cannot see that clash |
| 4. One registry for the whole running program              | cannot                    | Notes and Brief both keep `notes`: a false clash                                                                 |
| 5. Through the owner: `const notes = Notes.state("notes")` | works at a price          | declaring changes the program value. A file loaded late breaks a running program, and each library must be told its owner. **The closest to today's page** |
| 6. A layer for each state, whose construction registers it | works at a price          | each state is written twice, to use and to provide. That is the list, though the compiler checks it              |
| 7. A library that takes the program: `Undo.of(Notes)`      | cannot, alone             | it brings its own names, and the program inside stays closed                                                     |
| 8. Library values handed to the program                    | works at a price          | the list again in larger pieces. One that is used and not handed over is not seen                                |
| 9. No names at the start, the owner saved with each name   | works for the clash only  | at the first touch of `cards`, "renamed from `notes`" and "`notes` not touched yet" look the same                |

If moving the declaration is not wanted, way 5 is the one to look at next.

## What construction costs

- **A state is not on the program's type any more,** and not in a step's requirements. Today two states with one name and different
  types do not compile. Here every clash is a refusal at the start, also the ones today's compiler cannot see.
- **The names are known only after the program was constructed,** and that needs the host's services. A tool that wants the names without
  running anything cannot have them. A list could give that. Today's `Program.inspect` does not promise states, so nothing is lost now.
- **A handle cannot be used from outside.** A page or a test asks through an input or an output, not with `State.get(notes)`.
- **Construction runs before the refusal.** Work it forks can reach outside before the start is refused. An empty step first
  makes it wait (`test/kernel.test.ts`, last test). A library author has to know that.
- **Giving undo its handlers is by hand:** `undo.around({ ... })`, and `...Undo.inputs` in the declaration. Leaving out `around` does not
  compile, since `undo` and `redo` then have no handler. The reading study's `pipe(Undo.undoable)` is shorter. I did not try to have both.

## Snapshot and commit

**The step's entry is the commit, and it alone decides.** Undo's history is in the same entry as the step it remembers. A test reads
the rows to check it.

**A snapshot is a copy here.** In the ledger candidate it was not quite: a lost snapshot stopped the open, and a changed one was believed.
Now each piece carries a print, and one that is gone or does not fit is left aside while the steps are read from the first. With
the snapshots emptied, changed by one word or deleted, the notes, undo, redo and the next id are the same as with them. The print
finds damage, not a forger. This holds only while no old step is ever deleted.

## The three promises

| Promise                             | Test                                                                                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Two writers on one journal          | a copy frozen in a step writes nothing when it wakes. Twelve copies in turn: 60 of 60 messages, once each. A copy that writes between another's look and its first write makes the other look again |
| An accepted input is safe           | the copy dies right after it took the input, new code is refused, and the old code does the input with no sender                                       |
| A host refuses a whole step         | no catch and no retry sees it, and nothing is kept, not in undo's private history either                                                               |

The shared suite passes C1 to C7 at 3 seeds. **Still running as this is pushed:** 25 seeds, a kill at each committed write, real `SIGKILL`s and
two real processes.

## Bytes and time

1,000 saves: 0.76 MB plain and 1.59 MB with Undo, the same as the ledger candidate to the byte. Today's product takes 192 MB for 1,000
plain saves (`lab/contenders/today/REPORT.md`, section 6). **Larger sizes are still running.**

## What Schema did, and what it could not

**Did, so Kalfa need not own it:** the private history's shape and its bytes. The fresh value, apart from the default for old data, and a type
that says whether a schema has one. The refusal of missing and unknown fields, naming the field. `JsonPatch` for a step's changes.

**Could not:**

- **Make two writes one.** Example 1, last test.
- **Know that a name is gone or taken.** A schema sees one value, never the set of names.
- **Follow a rename inside a library's own history.** That history holds state names as plain text, so the kernel translates them.
- **See every field that would be dropped.** With a union that has the old shape first, a strict read passes and the next write drops the
  field, in silence (`4-construction.test.ts`, the test named CANNOT). The second opinion on `record` found the same. A list does not help either.

## What I built on

The ledger candidate, `lab/candidates/ledger/`, since it already runs on the product's Ledger. Its page, steps, patches, tools and
host refusal are used as they are, by import. Three files differ: `kalfa/State.ts` with `kalfa/Names.ts` (making a state, and the checks,
139 lines), `kalfa/Process.ts` (about 47 lines added, 25 removed) and `kalfa/Store.ts` (about 47 added, 39 removed). The main change there is that an
open is now two parts: `look` reads, and `claim` makes the first write. Before, opening took the process from a running copy and only then
looked at the data. **Any design that refuses at the start needs that order, list or no list.**

`test/mutants.mjs` breaks eleven promises one at a time in a copy of the folder. The tests catch each one.

## What this cannot tell us

- **Whether people or agents write this form well.** Nobody but me has written a program in it. The agent experiment was not run on it.
- **Anything about the product's own code.** The count of declarations is by text search. I did not try the form on `Program.implement`,
  and did not size that work.
- **A program with hundreds of saved names.** Every saved value is decoded at each open. The largest here was 10,000 notes in one state.
- **Renaming a family,** or one key of it. Not built. It is refused, not lost.
- **A rename with a changed shape at once.** The parts are there. I did not test them together.
- **Meaning that changes under the same shape** (euros to cents). Nothing here sees it.
- **Ways 2 to 9 on a real kernel.** They are models, and a cleverer version of way 5 may exist.
- One machine, one night, one author who also wrote the tests.

## Run it

```sh
pnpm install --frozen-lockfile                                # at the root
cd lab && npm install && node findings/construction/setup.mjs
npx vitest run findings/construction/examples findings/construction/test/kernel   # 3 seconds
npx tsc --noEmit -p findings/construction
npx vitest run findings/construction/test/conformance         # minutes
npx vitest run findings/construction/test/kills               # minutes
REAL=1 npx vitest run findings/construction/real              # real processes and SIGKILL
node findings/construction/test/mutants.mjs                   # half a minute
node findings/construction/bench/measure.ts undo 1000
```
