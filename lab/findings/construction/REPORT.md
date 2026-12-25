# Can construction carry the names? (work in progress)

## Latest

- **All five examples run, 42 tests, in `examples/`.** The answer so far: **no second list is needed for any of the three checks**, if a
  program's states are made while it is constructed (`4-construction.test.ts`). Nine other ways are in `4-ways.test.ts`, each with its
  smallest failing case or its price. A state declared beside the program, as today, cannot carry the names.
- **A renamed saved name** is refused before the first write, and the old code goes on (`2-rename.test.ts`). With its old name given, undo
  and redo go across the change.
- Two writers, an accepted input and a host's refusal hold (`test/kernel.test.ts`). The long runs and the cost are under way.

- **First answer: construction can carry the names.** `programs/Notes.ts` makes its three states with `yield* State.make(...)` while the
  program is constructed. Undo makes its own private one. Nobody writes a list, and the kernel has every name before the first
  step. Notes, Watch and Brief in this form pass the shared suite, C1 to C7, 3 seeds so far. The tests of the three checks come next.

- **Point 1 runs.** `examples/1-private-history.test.ts`: a library owns a local schema for its private undo history and restores it
  from saved bytes with `effect` alone. What it then lacks is one atomic write: a stop between the notes' bytes and the
  history's bytes makes undo take back the wrong step (last test in that file).

Run: `cd lab && npm install && node findings/construction/setup.mjs && npx vitest run findings/construction/examples`
(the setup needs `pnpm install --frozen-lockfile` at the root).
