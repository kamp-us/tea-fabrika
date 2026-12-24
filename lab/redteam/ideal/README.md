# Second opinion on "ideal"

[`REPORT.md`](./REPORT.md) has the verdict. Everything here runs from `lab/`, and the builder's folder is untouched.

```sh
npx tsc --noEmit -p redteam/ideal
npx vitest run redteam/ideal/breaks redteam/ideal/changes          # green while each break is there
SHOW=1 npx vitest run redteam/ideal/breaks redteam/ideal/changes   # the same tests, each break failing with its own message
npx vitest run redteam/ideal/conformance                           # the shared suite. `as-handed-in` fails 4 tests, as REPORT.md says
npx vitest run redteam/ideal/sigkill                               # real processes and a real SIGKILL, about 25 seconds
npx vitest run redteam/ideal/fixed redteam/ideal/manifest redteam/ideal/apart

# Any of these tests, or the builder's own, with the patched kernel in place of the builder's:
SHOW=1 npx vitest run --config redteam/ideal/fixed/vitest.config.ts redteam/ideal/breaks
KERNEL=fixed npx vitest run redteam/ideal/sigkill
```

- `conformance/`: the adapter to the shared black-box suite, over the builder's SQL journal on a real SQLite file.
- `breaks/`: the counterexamples. Each test states what should hold.
- `changes/`: the five changes a maintainer would make to Notes.
- `sigkill/`: a small world as real node processes.
- `lib/`: three stranger's libraries (a rate limit, an audit trail, a second undo).
- `growth/`: what a long life costs, and what a snapshot saves.
- `fixed/`: the builder's kernel with sixteen marked changes, F1 to F16. A probe, not a proposal to ship.
- `manifest/`: a variant where a program lists its states. `apart/`: declaration and implementation in two pieces.

The builder's `mistakes.test.ts` rewrites its own `FACTS.txt` when it runs: `git checkout -- contenders/ideal/test/FACTS.txt`.
