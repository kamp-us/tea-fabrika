# q8 control: Undo never says it took back work that already ran outside

## Prediction

A plain list of steps, each marked `local` or `outside`, and an undo that reports only the local ones as taken back, gets the behavior with no special mechanism.
I expect the test to pass: the undo result names the outside step as "not taken back" and the made-up recorder still holds its one send.

## What ran

Command, from `lab/`: `npx vitest run findings/v1/late/q8-control`

Saw: 1 file, 3 tests, 3 pass. The prediction held.

- [`control.test.ts`](./control.test.ts) uses no lab code. It is a plain list of steps. A local step keeps a way back. A step that sent work outside keeps only the mark `asked`.
- Undo of `start` answers `blocked, asked`, twice in a row, and the made-up recorder still holds its one send. This is the same answer as move 13 in `../../w-outside/REPORT.md`.
- Undo of a label after a `start` answers `undone` for the label, then `blocked, asked` for the `start` (move 14).
- All 81 scripts of 4 moves from `start`, `label`, `undo` ran. No undo answered `undone` for a `start`, and no undo changed the recorder.
- Only `npm install` was run for setup. The four `setup.mjs` scripts were not run, since the test imports nothing from the lab.

## What this cannot show

It cannot show that the lab's `Scoped.ts` keeps the same rule, or what happens when the send is in doubt (a stop mid-send), a step mixes local and outside work, or a cancel reports `canceled` for work that ran: the control has one process, no restart and no cancel.
