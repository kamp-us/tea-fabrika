# t2872: test depth follow-ups

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2872, three leftovers from
https://github.com/kamp-us/tea-fabrika/pull/2861. Today's version (`.github/ci`) plus one doc comment in `next/`
(`next/packages/vitest/src/Depth.ts`). Small: three files changed, about 10 product lines, about 40 test lines.

## How others do it

- fast-check 4.10.2 (`pnpm-lock.yaml`) runs the `examples` first and counts them inside `numRuns`; the repo already
  notes this in `kalfa/quality/src/vitest/RunFolder.integration.test.ts:149`. So a tally filled inside the property
  also counts the examples.
- The repo's own fix, from PR 2861: D1 in `.github/ci/depth.repo.test.ts:312-360` marks each example with
  `pinned: true` and adds a kind to the tally only when `pinned` is undefined. LS4 takes the same shape. No new helper.

## The three changes

### 1. LS4 counts only generated draws

`.github/ci/lint.repo.test.ts:126-152`. Today the four pinned examples put `whole-repo`, `suffixed` and `not a pass`
into `kinds`, so dropping the arm that draws any of those three stays green. Only `pass` has no example.

Shape, following D1:

```ts
type Draw = { readonly kind: Kind; readonly name: string; readonly pinned?: true };

const pinned = (kind: Kind, name: string): [Draw] => [{ kind, name, pinned: true }];

fc.property(drawn, ({ kind, name, pinned: example }) => {
  if (example === undefined) {
    kinds.add(kind);
  }
  expect({ kind, name, pr: pr(name), all: every(name) }).toEqual({ kind, name, ...EXPECTED[kind] });
});
// examples: pinned("whole-repo", "lint:layers"), pinned("suffixed", "lint:deadline"), ...
```

`drawn` keeps its type as `fc.Arbitrary<Draw>`; its arms never set `pinned`. Update the comment above the
`expect([...kinds]...)` line to say the tally reads generated draws only, and add the new plants to the law's
`// Plant:` comment.

Traced: run 1 is the example `{ kind: "whole-repo", name: "lint:layers", pinned: true }`. The selection check runs
and passes; `kinds` stays empty. Runs 5 to 200 are drawn from `drawn`; with the (b) arm deleted, no draw is
`whole-repo`, so `kinds` ends as `["not a pass", "pass", "suffixed"]` and the final `toEqual` is red. Today the
example would have added `whole-repo` and the law stays green.

`*.repo.test.ts` files do not run under the mutation box's `MUTATE_RUNS` cap (the package `test` script
excludes `*.repo.test.*`), so no `capped` guard is needed, as D1 has none.

### 2. fast-times label names both depth variables

`.github/ci/fast-times.ts:325` builds the label from `FABRIKA_TEST_DEPTH` only. New text:

```ts
const NEW_DEPTH = "KALFA_QUALITY_VITEST_DEPTH"; // @kalfa/quality's DEPTH_VARIABLE; FT9 pins the two equal
const depth = `FABRIKA_TEST_DEPTH ${env["FABRIKA_TEST_DEPTH"] ?? "unset"} and ${NEW_DEPTH} ${env[NEW_DEPTH] ?? "unset"} (unset is fast)`;
```

Call (75% sure): read the name as a literal in `fast-times.ts` and pin it in the test, not import
`DEPTH_VARIABLE` there. Why: `@kalfa/quality/vitest`'s index also loads `Base.ts` (`vitest/config`) and decodes the
depth at load, which throws on a bad value; a report step run with `node` should not load Vitest's config or crash
before it writes its table. `.github/ci` may import the package (it is in `dependencies`, and
`depth.repo.test.ts:5` does), so the test imports `DEPTH_VARIABLE` and holds the two names equal. Cost: one literal
that FT9 guards.

No test covers the label today: FT6 (`.github/ci/fast-times.repo.test.ts:797`) runs the program but checks only the
files table rows and the replayed task, and its env copies `process.env`, so the label's value varies by machine.

### 3. Depth.ts drops the dead citation

`next/packages/vitest/src/Depth.ts:4-5`: "and lint holds that (`fabrika/runs-from-depth`)" goes; the sentence keeps
its meaning: "A law over real IO reads its case count here, never as a number of its own." The rule was removed
(it lived in `oxlint-plugins/runs-from-depth.ts`, per `.kalfa/quests/t1029-PLAN.md`). `rg -uu "runs-from-depth"`
outside `.kalfa/` finds only this line; inside `.kalfa/` only old quest plans name it, which are records and stay.
No new lint rule (lead's call): an oxlint built-in cannot tell a real-IO law from an in-memory one.

## Laws

| Law                                                                                                                                                                                         | Kind                                       | Inputs                                                                                                                                                                                                                                                                              | Plant (turns it red)                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| LS4 (changed): property: `lint-pr` runs every `lint:` pass but the three whole-repo ones, `lint` runs every pass, and every kind is drawn by the generator, the pinned examples not counted | test, `.github/ci/lint.repo.test.ts`       | `drawn` arms (a) to (d), seed 2467, `runsFor({ fast: 200, full: 1000 })`, four pinned examples                                                                                                                                                                                      | Existing four plants stay. New, test-side (the generator is the code under guard here): delete arm (b) `whole-repo`, or (c) `suffixed`, or (d) `not a pass`. Each is green on main today (its pinned example fills the tally) and red after. Builder runs (b) and (c) both ways and names them in the commit body. |
| FT9 (new): scenario: the program's run table names both depth variables with each one's own value                                                                                           | test, `.github/ci/fast-times.repo.test.ts` | pinned, not generated: one spawn of the program (about a second), env with `FABRIKA_TEST_DEPTH` deleted and `DEPTH_VARIABLE` (imported from `@kalfa/quality/vitest`) set to `full`, one run summary as FT6 writes. Distinct values catch a swap; a draw adds nothing over two names | Drop the new name from the label (today's main: red). Read `FABRIKA_TEST_DEPTH`'s value under the new name. Misspell the literal so it differs from `DEPTH_VARIABLE`.                                                                                                                                              |

Depth.ts's comment change has no law: prose no program reads; `pnpm lint` covers it.

## Files

| File                                 | Change                                                        | Product lines expected |
| ------------------------------------ | ------------------------------------------------------------- | ---------------------- |
| `.github/ci/lint.repo.test.ts`       | LS4: `Draw` type, `pinned` helper, tally guard, plant comment | 0 (about 12 test)      |
| `.github/ci/fast-times.ts`           | label names both variables                                    | 2                      |
| `.github/ci/fast-times.repo.test.ts` | FT9, reusing FT6's `write`/`summaryOf` helpers                | 0 (about 30 test)      |
| `next/packages/vitest/src/Depth.ts`  | drop the citation from the doc comment                        | 1                      |

## Size

1. One pull request, one slice, under an agent hour. Checks: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest
   run .github/ci/lint.repo.test.ts .github/ci/fast-times.repo.test.ts`, then
   `nice -n 15 pnpm exec turbo run test typecheck --affected`.

No new domain words.

## Findings

None outside the ticket. (The `depth` text also feeds the files table caption, so change 2 reaches both tables.)

## Open questions

None for the owner. The one call above (literal plus pinned test over an import) is mine, 75%.
