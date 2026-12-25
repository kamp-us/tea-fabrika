# Follow-up to q1: the edit and resend check on candidate 2

Guess, written before any run: on candidate 2 the resend of `m1` after an edit is also refused, the count of notes
stays the same, and Brief does hear the edit. This is a guess from the review's reading, not from a run.

## What ran

Not run. The session started at 07:50 UTC with a hard stop at 07:54 UTC. Setup (two installs and four setup
scripts) does not fit in three minutes, so no test file was written and nothing was run.

The command that was meant to run, from `lab/`:

```sh
npx vitest run findings/v1/late/follow-q1/
```

## What this cannot show

It shows nothing about candidate 2. The open point in `lab/findings/v1/late/review-q1/REVIEW.md` is still open:
the c2 notebook in `lab/findings/v1/study/notes/c2/` was not copied, no `edit` input was added, and the c2 host
rule in its `open.ts` was not read in this session. The guess above is unchecked.
