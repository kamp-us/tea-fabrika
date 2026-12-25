# q5-example

Prediction: a preview that sends work and is then rejected leaves the recorder of real requests at 0.
I expect the lab code in `study/futures/two-futures/` already does this, so the example passes.

## What ran

From the repo root, once: `pnpm install --frozen-lockfile` (without it the run stops on a missing package,
`fast-sha256`, in `kalfa/ledger`). Then from `lab/`: `npm install`, the four setup scripts in the brief, and

```sh
npx vitest run findings/v1/late/q5-example
```

## What I saw

The test failed, 1 of 1, and that is the gap. The prediction was wrong.

- The original read `["buy milk"]` after the preview was rejected. The preview's note did not reach it.
- The recorder of real requests saw 1, not 0: `AssertionError: expected 1 to be +0`.

The example in `preview.test.ts` is a small program on `candidate2/kalfa.ts` with one input, `save`. The preview is
a copy of the saved folder with proposed code that asks an outside checker from inside the step. Rejecting the
preview stops it and deletes its folder. The saved state stays local. The outside request does not: it is sent when
the preview handles the message, and nothing holds it back or takes it back on rejection. This agrees with the
count in `study/futures/two-futures/builder/REPORT.md` (1 request from preview B).

## What this cannot show

One run of one made-up input, with the outside call written as a plain `Effect.sync` in the step: it cannot show
whether a program that sends outside work through some other path of the lab (a port or a scoped edit) would hold it.
