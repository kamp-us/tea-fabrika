# Second opinion on the prototype "atom"

Start with [`REPORT.md`](./REPORT.md). Every counterexample is a test here. The prototype in `lab/contenders/atom/` is
not changed. Run from `lab/`, after `npm install`:

```sh
npx vitest run redteam/atom            # green: every break still behaves exactly as reported (about 30 seconds)
SHOW=1 npx vitest run redteam/atom     # red: every test named BREAKS fails, the law on one side, the fact on the other
npx tsc --noEmit -p redteam/atom
SEEDS=100 npx vitest run redteam/atom/conformance -t "C3 the"    # one property, more seeds
```

| File | What |
| --- | --- |
| `claim.ts` | how a counterexample is kept, and a store that outlives a process |
| `driver.ts`, `conformance.test.ts` | the adapter to `lab/conformance` and its run |
| `write.test.ts` | what a step really saves |
| `copies.test.ts` | two live copies of one process, trouble at the store, connections |
| `evolve-undo.test.ts` | saved data from another version, Undo, shared keys |
| `torn.test.ts`, `torn-child.ts` | a real process killed by a real signal, on files and on SQLite |
| `audit.ts`, `audit.test.ts` | a stranger's library, and what Undo costs |
| `reading-side.ts`, `reading-side.test.ts` | the reading half of the model on a different step engine |
