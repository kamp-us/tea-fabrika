# q4-example

Prediction: the moment pointer is tied to the decision line by position or id, so after the line is reworded it still lands on that line.
I expect it not to pick the unchanged copy in the appendix; if the pointer finds its target by matching text, it will pick the copy and show the gap.

## What ran

From `lab/`, after `npm install` (the four `setup.mjs` steps were not run; this test needs none of them):

```sh
npx vitest run findings/v1/late/q4-example
```

Result: 4 tests, 2 passed, 2 failed. The failures are the gap, so the prediction was wrong.

The input is the builder's revision 8 (decision line at place 3, "Appendix" at 4, copy at 5) with the line at
place 3 reworded to "Storage: each note gets a file of its own." The handle is the one for the accepted storage
decision, from `study/futures/moment/builder/moment.ts`.

| Strategy        | Answer              | Picks the copy? |
| --------------- | ------------------- | --------------- |
| `position`      | `here` at place 1   | no              |
| `quote`         | `here` at place 5   | yes, test fails |
| `quote+context` | `here` at place 5   | yes, test fails |

Why: once the line is reworded, the old words match one paragraph only, the copy. `resolve` returns a single match
as `here` and never checks the neighbors, so `quote+context` gives the same answer as `quote`. The `position`
pointer passes only because it points at place 1, which now holds the Undo line: it misses the copy and the
decision line both.

## What this cannot show

It is one made-up revision on the builder's pointer alone: it says nothing about the skeptic's readers, about a
copy that is also reworded, or about whether a pointer with a stable id for the paragraph would close the gap.
