# eventlog, second opinion

The verdict is in [`REPORT.md`](./REPORT.md). Run from `lab/` after `npm install`:

```sh
npx vitest run redteam/eventlog                       # everything: a counterexample passes while the defect is there
RED=1 npx vitest run redteam/eventlog/breaks redteam/eventlog/snapshot redteam/eventlog/lib   # see each one fail
npx vitest run --config redteam/eventlog/ledger/vitest.config.ts   # the kernel on the product's own Ledger
npx tsc --noEmit -p redteam/eventlog                  # types (all but ledger/, which reads product source)
node --expose-gc --max-old-space-size=12000 redteam/eventlog/size/start.run.ts churn 1000000
node --expose-gc --max-old-space-size=12000 redteam/eventlog/snapshot/start.run.ts churn 1000000
node redteam/eventlog/size/more.run.ts
```

- [`adapter.ts`](./adapter.ts), [`conformance.test.ts`](./conformance.test.ts): the shared suite, on SQLite.
- [`breaks/`](./breaks): counterexamples, by letter: F folds, U undo, E evolution, P processes. `I1` holds.
- [`kill/`](./kill): real processes and a real `SIGKILL`. [`lib/`](./lib): a rate limit and an audit trail.
- [`upstream/`](./upstream): the kernel on upstream's `EventJournal`. [`ledger/`](./ledger): on the product's Ledger.
- [`size/`](./size), [`snapshot/`](./snapshot): start time and memory, and the snapshot the builder left out.
