# The outside review of the flow design, as it was handed back

These are the files of an outside review of the fabsh and flow design, run on 2026-12-13 by another model that had no
part in the design. Nothing here was edited after the review ended, so its wording, its line numbers and its style are
its own. This branch is a primary source and is never merged.

- `review.md`: the review. 32 findings, what holds, what is missing, what it would cut, and five questions.
- `BRIEF.md` and `README.md`: what the reviewer was asked and what it was given.
- `design/`: the three records it read. `01` and `02` are copies of the flow answer and the fabsh answer as posted.
  `03-decided-since.md` is a note of what had been decided after them, as it stood that evening.
- `notes/`: the reviewer's own checks. `check.mjs` gives `results.txt` (22 checks), and `recovery.mjs` gives
  `recovery.txt` (360 orders of one delivery).
- `lead-rerun.txt`: the same 22 checks run again by the designer (the agent that led the design sessions), with the
  same results.

The review also read a throwaway prototype and a copy of this repository. Neither is copied here. The prototype's
branch is linked from its answer: https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060

Some of `design/03-decided-since.md` was changed by later rulings. One example: it says a parent room only gives its
child a starting value, and decision 0124 says a child follows its parent until it gets its own access. Where these
files and the decisions differ, decisions 0122 to 0138 and the posted answers are right.

The findings, each with what has been ruled since, are indexed on main in
`.kalfa/research/flow-design-outside-review.md`.
