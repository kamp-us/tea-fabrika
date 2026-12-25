# q9-example

Prediction: an Undo made before the program is upgraded will not survive the upgrade as the code is now.
I expect the example to show the gap, since the Undo is held by the old program's own scope.

## What ran

Setup: `cd lab && npm install`, then the four setup scripts of the brief. The first run could not load
`fast-sha256` for `kalfa/ledger`, so I also ran `pnpm install --frozen-lockfile --filter @kalfa/ledger...` at the root.

Command, from `lab/`: `npx vitest run findings/v1/late/q9-example`

The test is [`undo.test.ts`](./undo.test.ts). Two saves, an archive, the Undo button for the archive is held, the
program is closed and opened again, and the held button is sent.

| The program opened again                                                  | `undo` answers | Active notes after | `nextUndo` same as held |
| ------------------------------------------------------------------------- | -------------- | ------------------ | ----------------------- |
| The same code (baseline)                                                  | `undone`       | 1 and 2            | yes                     |
| The upgrade: `w-replace/notes2.ts`, `notes` migrated to `book`, Undo kept | `changed`      | 2 only             | no                      |

So the example shows the gap. The prediction held: the held Undo is not good after an upgrade that changes the state
layout. It fails safe: it answers `changed` and undoes nothing. This matches `w-replace/trace.test.ts`.

First run: 1 passed, 1 failed (`expected "changed" to be "undone"`). I then marked the wanted case `it.fails`, so
the file is green while the gap stands and goes red when the gap closes. Second run: 1 passed, 1 expected fail.

What this cannot show: an upgrade that keeps the state layout, an upgrade of Undo's own library (`Scoped.ts`), or
whether `changed` is the right answer or a migration of the Undo log should carry the button over.
