# A second opinion on the candidate "component"

[`REPORT.md`](./REPORT.md) is the result. Every test named `BREAKS` passes while the failure is there. Run from `lab/`:

| Path | What it is | How |
| --- | --- | --- |
| `breaks/` | The counterexamples, and a fuzz of the encoder | `npx vitest run redteam/component/breaks` |
| `real/` | Real processes, `SIGKILL` and `SIGSTOP`, on one SQLite file | `npx vitest run redteam/component/real` |
| `conformance/` | My adapter to the shared suite, with a kill at each SQL statement. `awake.sh` breaks the kernel to see it fail | `npx vitest run redteam/component/conformance` |
| `lib/` | Three libraries on three models | `npx vitest run redteam/component/lib` |
| `fixed/patch.sh` | Six mends in a throwaway copy, to tell a bug from the shape | `sh redteam/component/fixed/patch.sh` |
| `measure/` | Size and time | `node --no-warnings --expose-gc redteam/component/measure/size.ts` |
| `newcomer/` | What three fresh agents wrote. `.txt`, since each belongs beside its own copy | |
