# Second opinion on names from construction

Work in progress. Checked at `1ff2139` of `claude/lab-x-construction`.

## Latest

- **Identity is the name alone: confirmed.** 40 drawn versions of one program, each with another order and other routes (helper, loop, condition,
  three calls deep, computed), read each other's data. It is not hooks.
- **The first counterexamples that sit on construction itself** (`breaks/2-construction-is-early.test.ts`): a state read during construction gives the
  fresh value although its rename was declared (`B1`). A new copy never gets in while a busy old copy writes faster than the new one
  constructs, and it constructs again each time (`B5`). A step taken in the body of construction hangs the start for ever (`B4`).
- **Others would hit a list too** (`breaks/3-upgrades.test.ts`): undo brings back bytes the code cannot read, and the process never opens again (`U1`).
  A release that adds one state locks the old code out once it has opened (`U6`).
- **Families:** new code that builds its keys another way reads all of them as fresh, in silence (`F1`).

Set up: `cd lab && node findings/construction/setup.mjs && node redteam/construction/setup.mjs`, then `npx vitest run redteam/construction/breaks`.
A test in `breaks/` passes while its failure is there. One named HOLDS is a promise that stood.
