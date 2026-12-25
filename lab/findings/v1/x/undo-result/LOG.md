# undo-result: log

## Guess, written before any run (08:02 UTC)

- Right behavior: a result of outside work is a fact about the world. Undo must not take it back. So Undo of the
  input that recorded a result should be refused, the same as Undo of the step that asked for the work.
- I expect the smallest good mend is an input marked as recording outside work: one flag where the input is
  declared, and a few lines in the Undo library that refuse it. I guess under 15 lines.
- I expect a state marked as not reversible to be too wide: it will also block Undo of plain edits that touch the
  same state. I expect a rule in the page to be the fewest lines and the easiest to get around, since a second page
  or a direct call skips it.
- I expect the best mend to still break on a step that writes both a plain edit and an outside result in one
  message, and on a later plain edit to a state the result also wrote.
- Wrong if: the flag on the input costs more than 30 lines, or the state mark blocks nothing extra, or the page
  rule cannot be skipped.

## What ran (08:02 to 08:04 UTC by `date -u`)

- Setup as the brief says. All from `lab/`.
- `npx vitest run findings/v1/x/undo-result --maxWorkers=2`: 22 tests, 18 passed, 4 failed as expected (`it.fails`).
- `npx vitest run --config findings/v1/x/undo-result/edits.vitest.config.ts --maxWorkers=2`: the Undo tests of
  `findings/edits/` with my `Scoped.ts` swapped in. 75 passed of 75. The plain run of `findings/edits` is also 75,
  not the 96 the brief names. I did not find the other 21.
- The same run with `said: "block"` as the default, tried once and put back: 70 passed, 5 failed.
- `npx tsc --noEmit -p findings/v1`: clean.
- Decided without asking: the fourth way (`said`) is mine, the brief names three. The clock in this box read
  08:01 to 08:04 for the whole job, so I did not need the hard stop.
