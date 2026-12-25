# Can construction carry the names? (work in progress)

## Latest

- **First answer: construction can carry the names.** `programs/Notes.ts` makes its three states with `yield* State.make(...)` while the
  program is constructed. Undo makes its own private one. Nobody writes a list, and the kernel has every name before the first
  step. Notes, Watch and Brief in this form pass the shared suite, C1 to C7, 3 seeds so far. The tests of the three checks come next.

- **Point 1 runs.** `examples/1-private-history.test.ts`: a library owns a local schema for its private undo history and restores it
  from saved bytes with `effect` alone. What it then lacks is one atomic write: a stop between the notes' bytes and the
  history's bytes makes undo take back the wrong step (last test in that file).

Run: `cd lab && npm install && node findings/construction/setup.mjs && npx vitest run findings/construction/examples`
(the setup needs `pnpm install --frozen-lockfile` at the root).
