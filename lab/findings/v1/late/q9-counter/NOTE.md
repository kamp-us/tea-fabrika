# q9 counter: Undo across an upgrade

Prediction: an Undo held from before an upgrade breaks when the new version changes the shape or the key of the
state the Undo points at. I expect the old Undo to fail or to write an old-shaped value into the new state.

## What ran

Setup: `pnpm install --frozen-lockfile --filter @kalfa/ledger...` at the repo root (the lab imports the ledger
package, which needs `fast-sha256`), then the brief's setup lines. Command, from `lab/`:

```sh
npx vitest run findings/v1/late/q9-counter
```

3 tests passed, 3 inline snapshots written on the first run. [`rename.test.ts`](./rename.test.ts) saves one note,
archives it, holds the `nextUndo` button, kills the program, opens the same record with other code, and sends the
held button.

| The code that opens the record again                           | Held button | Active notes after |
| -------------------------------------------------------------- | ----------- | ------------------ |
| Control: the first code                                        | `undone`    | note 1 is back     |
| New code, same state name `notes`, same layout, folds retired  | `undone`    | note 1 is back     |
| New code, state renamed to `book` (`renamedFrom`), same layout | `changed`   | none               |

**Counter found.** The smallest breaking upgrade is a rename of the state and nothing else. The data and its layout
are the same, the Undo library has the same name and runs over the renamed state, and the button that was good
before the upgrade answers `changed` after it. It fails safe: nothing is undone wrongly, and the note stays archived.
This is smaller than the break `../../w-replace/` found, which needed a change of layout. The prediction held, in
the mild form: the old Undo is refused, it writes nothing wrong.

Not checked: why the rename breaks it. A likely cause is that the saved act names the state `notes`, as the old
trail lines do in `w-replace`. I did not read `Scoped.ts` to confirm.

This cannot show that a new code with the same state names always keeps the button good: one case passed, with one
note and one act, on a made-up record.
