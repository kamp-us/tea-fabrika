# Log: a program that starts work outside the process

Revision at the start: `e23b495` on `claude/v1-outside`. Started 06:50 UTC, 2026-12-25.

## Setup, as run

```sh
pnpm install --frozen-lockfile                 # repo root
cd lab && npm install
node candidates/joined/setup.mjs && node findings/edits/setup.mjs && node findings/author/setup.mjs && node findings/v1/setup.mjs
npx tsc --noEmit -p findings/v1                # clean with Deploys.ts and worker.ts in it
npx vitest run findings/v1/w-outside/outside.test.ts
npx vitest run findings/v1/test/programs.test.ts findings/v1/test/candidate2.test.ts
```

## Design, decided before any run

- One command, `work`: `run` hands the kernel's request id to the worker and waits for the result.
- The kernel runs an unanswered request again on reopen, under the same id, and does not tell `run` so. The page
  carries a "life" (made when the layer is built) in the request's payload. A request from an earlier life may have
  reached the worker.
- Two policies on one page. `resend`: ask again under the same id (right for a worker that remembers).
  `refuse`: do not ask, end the request with `unknown` (right for a worker that does not).
- R = worker remembers, page resends. N = worker does not remember, page refuses. N-naive = does not remember, page resends.

## Predictions, frozen before the first run of the tests

Counts are actual executions / answers from memory.

| #   | Move                                            | R                          | N                                  | N-naive  |
| --- | ----------------------------------------------- | -------------------------- | ---------------------------------- | -------- |
| 0   | control: start, the worker answers              | 1/0 done, one event        | 1/0 done, one event                |          |
| 1   | stop before the worker accepts, reopen          | 1/0 done                   | 0/0 unknown, no event              | 1/0 done |
| 2   | stop after it accepts, before that is kept      | 1/1 done                   | 1/0 unknown, no event              | 2/0 done |
| 3   | stop after the work is done, before the answer  | 1/1 done                   | 1/0 unknown, no event              | 2/0 done |
| 4   | the reply of start is lost, sent again, same id | 1/0, same job, one job     | 1/0, same job, one job             |          |
| 5   | cancel before the worker accepts                | 0/0 canceled               | 1/0 canceled (the work ran anyway) |          |
| 6   | cancel while the work runs                      | 1/0 canceled, one event    | 1/0 canceled, one event            |          |
| 7   | cancel after the work is done                   | 1/0 typed Ended, done      | 1/0 typed Ended, done              |          |
| 8   | cancel, then a late result                      | late, canceled, one event  | late, canceled, one event          |          |
| 9   | reopen, deliver a late result                   | taken or same, done        | unknown, then taken, done, 1/0     |          |
| 10  | the same result twice                           | taken, same, one event     | taken, same, one event             |          |
| 11  | a result that does not fit, by the hook         | refused, job still running | same                               |          |
| 12  | a result that does not fit, by the worker       | running, silent (REPORT 6) | same                               |          |
| 13  | Undo of start                                   | Blocked, asked             | same                               |          |
| 14  | Undo of a label while the job runs              | undone, running, 1/0, done | same                               |          |

The deciding case is move 2 with N. I expect `unknown` from `status` and no event, with one execution that the process
cannot see. With N-naive I expect 2 executions and `done`.

## Runs

### Run 1, 06:51 UTC

`npx vitest run findings/v1/w-outside/outside.test.ts`: 8 of 8 passed on the first run. Every count in the table
above held. No failed attempt so far: `tsc` was clean on the first try too.

Two things the run showed that I had not predicted in detail:

- Move 11: the hook's bad payload ends as a defect (`Die` with a schema issue), not as a typed failure.
- Move 14: after the job is done, `nextRedo` is still `Ready` for the label that was taken back.

## Predictions for a second round, frozen before run 2

| #   | Move                                                                | R                                  | N                          |
| --- | ------------------------------------------------------------------- | ---------------------------------- | -------------------------- |
| 15a | label, the result lands, then Undo of the label                     | Blocked, moved. The job stays done | same                       |
| 15b | label, undo, the result lands, then Redo of the label               | pressing it does not undo `done`   | same                       |
| 16  | the worker's answer does not fit, then a reopen (still not fitting) | 1/1 running, silent                | 1/0 unknown                |
| 17  | the deciding case, then cancel of the `unknown` job                 | (not the case)                     | 1/0 canceled, the work ran |

### Run 2, 06:52 UTC

`npx vitest run findings/v1/w-outside/outside.test.ts`: 9 of 9.

- 15a: **my prediction was wrong.** I expected `Blocked, moved`. Measured: `Ready`, the old button answers `undone`,
  the label goes back and the job stays `done` with its size. Undo takes back the label's own change and not the result.
- 15b: as predicted in substance. Redo answers `redone`, the job stays `done`.
- 16: as predicted. R: 1/1 and `running` for good, with a warning in the host's log only. N: 1/0 `unknown`.
- 17: as predicted. The caller is told `canceled` and an `ended canceled` event is said, and the work ran once.

One failed attempt: the first version of test 15 used a snapshot file. I replaced it with the values written out.

### Final check, 06:52 UTC

`npx vitest run findings/v1/w-outside/outside.test.ts findings/v1/test/programs.test.ts findings/v1/test/candidate2.test.ts`:
3 files, 33 tests, 33 passed (9 here, 24 in the two older files). `npx tsc --noEmit -p findings/v1`: clean.
No kernel change: 0 lines, no patch file. No paid call, no real service.
