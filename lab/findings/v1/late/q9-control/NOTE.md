# q9 control

Prediction: a plain undo log kept as data (old values in a JSON file) still undoes after the program is replaced by a new version.
No special mechanism is needed, as long as the new version reads the same log shape.

## What ran

Setup: `cd lab && npm install`. The four `setup.mjs` scripts were not run: the test imports no lab code.

Command, from `lab/`: `npx vitest run findings/v1/late/q9-control`

Saw: 1 test file passed, 1 test passed (vitest 5.1.2, 194 ms).

The test is `control.test.ts`. Version 1 edits a note and writes an undo entry (id, key, old value) to a JSON file.
Version 1 is then dropped. Version 2 is new code with a new feature and shares nothing with version 1 but the file.
It undoes the old entry, the note goes back to its first text, and a second undo of the same id answers `gone`.

So the plain way works: keep the undo as data on disk, not as a live handle in the program.

## What this cannot show

It cannot show the hard cases: a version 2 that changes the log's shape, an undo held as a closure or a live scope
(as in `../edits/lib/Scoped.ts`), or work that already ran outside. It uses none of the lab's code, so it says
nothing about whether the lab's Undo survives a replace.
