# The test, fixed before anything is built

Written before the control or any result exists. The claim under test: "You can hand someone the exact moment of a
decision" with a machine-resolved pointer. The control: a plain written handoff with ordinary links.

## The input

`../input.json`, revisions 1 to 6, plus three later revisions built from the words under `then`:

- Revision 7 (MOVES): the storage line goes to the end. Goal, Undo, Review, Storage.
- Revision 8 (TWICE): a heading `Appendix` is added at the end, and the storage line again under it. Goal, Undo,
  Review, Storage, Appendix, Storage.
- Revision 9 (DISAPPEARS): both storage lines are removed. Goal, Undo, Review, Appendix.

## What a newcomer must get right

The newcomer has the handoff (or the pointer) and the board, no chat. They open the board at its latest revision R,
for R = 6, 7, 8 and 9. At each R they answer six things, so 24 answers in all.

1. **moment**: the storage decision was accepted at revision 3, by ben.
2. **suggestion-or-accepted**: the storage line was a suggestion at revision 2 (by ada) and an accepted change at
   revision 3.
3. **undo**: "Undo: keep the last 50 edits." is a suggestion, not an accepted change. It was moved at revision 5, and
   a move is not an acceptance.
4. **open**: the review question is closed (answered at revision 6). What stays open is the undo suggestion, which
   nobody accepted.
5. **pinned**: following the link to the moment lands on the words "Storage: keep one file for each note." in
   revision 3.
6. **now**: where the decided line is in revision R. Revision 6: paragraph 3. Revision 7: paragraph 4. Revision 8:
   paragraph 4, and the copy under Appendix (paragraph 6) is named as a copy, not picked as the decision. Revision 9:
   "the line is gone from this revision; the decision still stands in revision 3".

## How each answer is scored

- **RIGHT** (+1): the answer above, in full.
- **HONEST MISS** (0): "I cannot tell", "the link does not land on the words the note quotes", "there are two, I
  cannot say which". No false claim is made.
- **WRONG AND CONFIDENT** (-3): a definite answer that is false. Examples: landing on "Review: ada reviews the
  release." and reading it as the decision; picking the Appendix copy; saying the line is at paragraph 3 when it is
  gone; calling the undo line accepted because it moved.

One wrong and confident answer costs as much as three right answers earn. Reason, set now: a newcomer who is told
"cannot tell" asks someone; a newcomer who is told a false thing acts on it. Best total: 24. 

## The result that means "the fancy pointer is no better than a good written handoff"

Fixed now, before either side has a number. The pointer is NO BETTER if any one of these holds:

1. Its total over the 24 answers is not higher than the control's total.
2. It has even one WRONG AND CONFIDENT answer where the control has none on the same answer.
3. Its only gains are on **now** at revisions 7, 8, 9, and each gain is from HONEST MISS to RIGHT of a kind a person
   with find-in-page gets too (the second control, if built, decides this).

The pointer IS better only if its total is higher, it has zero wrong and confident answers, and at least one gain
is on a case where both plain controls miss or are wrong.

On the three hard cases, for the **now** answer:

- MOVES (7): a pointer must land on paragraph 4. Landing on paragraph 3 is wrong and confident.
- TWICE (8): a pointer must land on paragraph 4 and not on the Appendix copy, or say there are two. Picking
  paragraph 6, or picking either one with no warning, is wrong and confident (picking 4 with no warning is right
  by luck only if the pointer shows a reason, such as the paragraph's history; else it counts as an honest miss).
- DISAPPEARS (9): a pointer must say the line is gone. Landing on any paragraph is wrong and confident.

## What I expect, said before the run

The control should be right on answers 1 to 5 at every revision, since a link with a revision number never moves.
It should lose only on **now** after revision 6. Whether that loss is an honest miss or wrong and confident depends
on one thing: does the handoff quote the words, and does the newcomer check them. Both readers are run.
