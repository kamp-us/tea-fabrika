# Late reviews: one question each

You are one of ten reviewers. Your name is `review-q<N>`, given in your prompt. **Hard stop: 07:52 UTC** by
`date -u +%H:%M`. Push what you have at 07:51 UTC, finished or not. Work alone: start no subagents.

Three workers probed your question, each alone: `lab/findings/v1/late/q<N>-example/`, `q<N>-control/` and
`q<N>-counter/` (one may be missing). The question is row N of the table in `lab/findings/v1/late/BRIEF.md`. The
director's reading of all thirty is `lab/findings/v1/late/RESULTS.md`, row N.

## What to do, in this order

1. Make `lab/findings/v1/late/review-q<N>/REVIEW.md` with one line: what you expect to find wrong. Commit and push
   to your branch `claude/late-review-q<N>` at once.
2. Read each probe's `NOTE.md` and its one test file. Check three things against the spec or code the probe names:
   does the test's input really ask the question; does the expected result follow from the spec, or did the worker
   write down what the code did; does the director's row in `RESULTS.md` say more than the probes show.
3. If you have time, run the one test that matters most from `lab/` and say what you saw. Setup:
   `pnpm install --frozen-lockfile` at the repo root, `cd lab && npm install`, then
   `node candidates/joined/setup.mjs && node findings/edits/setup.mjs && node findings/author/setup.mjs && node findings/v1/setup.mjs`.
4. Write in `REVIEW.md`: the answer first (the row stands, or what to change in it, in one sentence). Then each
   probe: sound, weak or wrong, with the reason and the line. Then what you ran or "not run". End with one line on
   what this review cannot show. Commit and push. Open no pull request. Send no message.

## Rules

Change nothing outside your folder. No paid calls, no outside services. Public repo: no secrets, no personal names.
Plain words, short sentences, no em dashes. End your commit message with the attribution lines your session gives
you.
