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
