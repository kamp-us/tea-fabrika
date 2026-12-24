# Red team: the "sql" prototype

[`REPORT.md`](./REPORT.md) has the verdict and how to run each part. A test named BREAKS is green while its counterexample
still happens.

- `adapter.ts`, `conformance*.test.ts`, `programs-aligned.ts`: the shared suite.
- `world-kill*.ts`, `child/`: real processes and a real SIGKILL.
- `step`, `connections`, `undo`, `evolution`, `newcomer` `.test.ts`: the counterexamples.
- `fixes.test.ts`: three fixes, on a patched copy.
- `cells/`: the three programs with typed cells only. `stranger/`: three libraries. `ledger/`: the step on Kalfa's Ledger.
