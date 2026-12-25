# undo-rename: Undo across a rename and a migration

**Answer.** A rename breaks a held Undo because of one line in the Undo library, not because of the kernel. A mend
of about 20 lines in a copy of the library keeps the held Undo good after a rename. A migration that changes the
layout is safe today and stays safe with the mend: the held Undo writes nothing to the saved record. Two guards
stop it, the library's marks and a version check in the kernel that I did not know about. I found no input where an
old-shaped value is written.

## Why a rename answers `changed`

Each edit the library saves names its state: `changes: [{ state: "notes", redo, undo }]`. A command picks its edits
with `names.has(state)` (`touches` in `Scoped.ts`), and `names` holds the names in today's code. After the rename
that is `book`, so no saved edit matches, the command sees an empty history and answers `changed`. It also shows
`{"_tag":"Empty"}`: the whole Undo history is hidden, not only the held button. The history is still on disk.

The kernel is not the cause. Its `apply` already reads an old name as the new one
(`Construction.nowOf(log.about().renamed, change.state)` in `Process.ts`). The library never gets that far.

## The mend

In `edits/lib/Scoped.ts`. The library reads its log through `logged`, which gives each saved edit and each mark the
name its state has now. The old names come from the state's own `renamedFrom`.

```ts
const old = new Map<string, string>();
const named = (name: string) => old.get(name) ?? name;
const renamed = (one: Act): Act => ({
  ...one,
  changes: one.changes.map((change) => ({ ...change, state: named(change.state) })),
});
// in `over`, for each state: for (const before of state.definition.renamedFrom) old.set(before, state.name);
```

## Numbers

| What                                                   | Number                              |
| ------------------------------------------------------ | ----------------------------------- |
| Lines the mend adds to `Scoped.ts`, with its two knobs | 42 added, 10 changed (`diff`)       |
| Lines of the mend without the knobs and comments       | about 20                            |
| Undo tests of `../../../edits/` on the copy            | 75 pass, 1 unhandled error          |
| The same tests on the untouched library                | 75 pass, the same 1 unhandled error |
| My tests in `rename.test.ts`                           | 8 pass, 1 `it.fails`                |
| `npx tsc --noEmit -p findings/v1`                      | clean                               |

The brief says 96 Undo tests. I found 75 in the three test files and did not look for the rest.

## What each case did

Two notes saved, the first archived, the button held, the program killed and opened with new code, the button sent.
"Wrote" is what the undo step put in the record for the notes state, read from the file.

| New code                                   | Library          | Shown before  | Answer    | Wrote to the record              |
| ------------------------------------------ | ---------------- | ------------- | --------- | -------------------------------- |
| None (control)                             | either           | ready         | `undone`  | the note un-archived             |
| Rename to `book`                           | as it was        | empty         | `changed` | nothing                          |
| Rename to `book`                           | mended           | ready         | `undone`  | `book`: `/0/archived` to `false` |
| Migration, same name (`wrap` or `reverse`) | as it was        | blocked, away | `blocked` | nothing                          |
| Rename and migration                       | mended           | blocked, away | `blocked` | nothing                          |
| Rename and migration                       | mended, no marks | **ready**     | `blocked` | nothing                          |
| Rename and migration, then a new edit      | mended           | blocked, away | `changed` | nothing                          |

`wrap` moves the list into `{ items }`. `reverse` keeps the schema and puts the newest note first, so the old path
`/0/archived` points at another note and no schema could catch it. In every case the same message id sent again gave
the same answer and added no step, and the record opened again after.

The two guards:

1. The library's marks. It keeps a short hash of each state's value. The migrated value has another hash, so the
   button shows `Blocked, away`. The mend must carry the marks to the new name. With the edits alone carried
   (`renames: "acts"`) the button is shown as ready and then refused.
2. The kernel. A saved change holds the version of its state, and `apply` refuses a change of another version
   (`cannot("version")`). This is what stops the write when the marks do not.

## The smallest inputs that still break the mend

Both are mild: nothing wrong is written.

1. **One note, and a migration that leaves this record's value alone.** Reversing a list of one item changes
   nothing. The marks agree, the button is shown as ready, and the kernel refuses it by version. A shown button that
   cannot work. It is an `it.fails` test. The library cannot fix it alone: it cannot read a state's version.
2. **Two upgrades.** Code 2 renames with `renamedFrom`. Code 3 takes that line out, which the kernel allows since
   it keeps the rename in the record. If the log was not written between the two, it still says `notes`, and the
   held Undo answers `changed` again. With one edit in between it answers `undone`. A fix would be to save the
   renamed log at open, or to let a library ask the kernel for the record's renames.

## Guesses that were wrong

- Guess 3: I expected the mended Undo to write an old-shaped value after a migration. It writes nothing, in all
  eight cases. I did not know of the version check in the kernel.
- I expected `marks: false` in the new code to switch the first guard off. It does not: the marks saved by the old
  code are still in the log. The case that does test "no marks" is `renames: "acts"`.
- Guess 1 and 2 held: the cause is the name, and the mend is small.

## How sure

Sure of the cause: I read the line and the mend of that line alone flips `changed` to `undone`. Fairly sure the
migration is safe for states declared with `migrations`: two guards, eight cases, read from the file. Less sure
beyond one program, one command and plain list data.

## What this cannot tell us

- A change of meaning with no declared migration has no version and may have the same value. Neither guard sees it.
  I did not test it.
- A renamed family of states is not mended: the mend reads `renamedFrom` of whole states only.
- The mend uses `state.definition`, which the kernel marks internal. Whether a library may read it is a design call.
- Redo across a rename was not tested, only Undo. Nor was a rename of the library itself (`edits`), or of the program.
- The right behavior after a migration may be to carry the Undo over by migrating the saved edits. I showed only
  that refusing is safe, not that it is what a person wants.
- The unhandled error in the Undo tests is there before my change. I did not find its cause.
