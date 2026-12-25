# Can construction carry the names? (work in progress)

## Latest

- **Point 1 runs.** `examples/1-private-history.test.ts`: a library owns a local schema for its private undo history and restores it
  from saved bytes with `effect` alone. What it then lacks is one atomic write: a stop between the notes' bytes and the
  history's bytes makes undo take back the wrong step (last test in that file).

Run: `cd lab && npm install && node findings/construction/setup.mjs && npx vitest run findings/construction/examples`
(the setup needs `pnpm install --frozen-lockfile` at the root).
