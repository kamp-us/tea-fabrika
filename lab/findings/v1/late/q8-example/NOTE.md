# q8-example: Undo never says it took back work that already ran outside

Prediction: the lab's code already holds this. An Undo of a step whose outside work ran answers something other
than "taken back", and the example test passes.

## What ran

Setup, from the repo root and then `lab/`: `pnpm install --frozen-lockfile --filter @kalfa/ledger...` (the lab imports
`kalfa/ledger`, which needs `fast-sha256`; without it the test file does not load), `npm install`, and the four
setup scripts the brief names.

Command, from `lab/`: `npx vitest run findings/v1/late/q8-example`

Saw: 1 file, 1 test, passed. The prediction held. On `w-outside/Deploys.ts` with the fake worker that remembers ids:

- After `start` ran outside once and the job was `done`, `nextUndo` is `Blocked`, of `start`, reason `asked`. It
  holds no edit, so a button has nothing to send.
- An `undo` sent anyway with a made-up name (`""`, `"0"`, `"1"`, `"start"`) answers `changed`. Never `undone`.
- A later `label` is `Ready`. Its `undo` answers `undone` and the label goes back. The job is still `done` with
  size 100, the worker still counts 1 run, and `nextUndo` is `Blocked, asked` again.

## What this cannot show

One program, one worker kind (`resend`), one order of moves, one process life. It does not try a restart, a Redo,
outside work that is not a `Command` ask (so the library cannot see it), or the `asks: "keep"` option.
