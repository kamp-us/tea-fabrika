# The exact moment of a decision: builder's report

## The answer

Partly. A handle can carry the moment of a decision to a newcomer with no chat, and on this input it answers all
three questions. But the part that answers them is not the text selector. The selector only finds the paragraph. The
revision, the kind of act (suggestion, accepted, moved, answered) and the person come from the log, and the handle
just carries them along.

The best handle (quote with neighbor paragraphs) was never wrong and confident across 45 checks (5 handles at 9
revisions): 43 right, 0 wrong and confident, 2 honest misses. Both misses are at revision 8, where the paragraph
appears twice. How sure: high for this input, low beyond it. The input is tiny and no paragraph is ever reworded.

## The source, and what was not read

The source chosen was the W3C Web Annotation Data Model, the section on selectors:
<https://www.w3.org/TR/annotation-model/>.

**The page could not be fetched.** This session's network rules refuse `www.w3.org`. So step 1 of the task is not
done as asked. What follows is from memory of the Recommendation (2017), not from a fresh reading, and no line of it
was checked today. Treat each claim as unverified until someone reads the page.

The mechanism it really had, as remembered:

- `TextQuoteSelector`: `exact` is the text to find, `prefix` is the text just before it, `suffix` the text just
  after. It finds a span by its words, so it survives a move.
- `TextPositionSelector`: `start` and `end` character offsets. It is cheap and breaks when anything before it changes.
- Refinement (`refinedBy`): one selector narrows the result of another.
- State (`TimeState`, with a time or a cached copy): which version of the resource the selectors were made for.
- The model does not say what to do when a quote matches twice or not at all. That is left to the program.

## Where the demo goes beyond the source

| Part of the handle                                                  | From the source?                                                                                                        |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `exact`, `prefix`, `suffix`                                         | Yes in shape. BEYOND: the unit is a whole paragraph, and prefix and suffix are the neighbor paragraphs, not characters. |
| `position`                                                          | Yes in shape. BEYOND: a paragraph's place in the list, not character offsets.                                           |
| `rev`                                                               | Close to a state. BEYOND: a revision number, not a time.                                                                |
| `kind`, `by`, `step`                                                | BEYOND. The model has no "accepted" or "suggested". These come from the board's log.                                    |
| "cannot tell" when two places match and the neighbors match neither | BEYOND. The rule is this demo's choice.                                                                                 |
| Answers to the three questions                                      | BEYOND. They are read from `kind`, `by` and `rev` of all handles, not from a selector.                                  |

## What is built

- `moment.ts`: `makeHandles` (one handle for each log entry), `resolve` (a handle against any revision, by one of
  three strategies), `laterRevisions` (revisions 7, 8 and 9 from the words in `then`), `truth`, `judgeAt`, `count`,
  `answers`.
- `replay.ts`: from `lab/`, run `node findings/v1/study/futures/moment/builder/replay.ts`. It prints the handles, the
  answers, every outcome and the counts.
- `moment.test.ts`: from `lab/`, run `npx vitest run findings/v1/study/futures/moment/builder/`. 4 tests pass.

The answers at revision 6:

1. The storage decision was accepted at revision 3, by ben (log step 1).
2. "Undo: keep the last 50 edits." is a suggestion.
3. Still open: that Undo suggestion (ben, revision 4, accepted by no one). The review question was answered at
   revision 6.

## The counts

5 handles at 9 revisions is 45 checks for each strategy.

| Strategy                | Revisions | Right | Wrong and confident | Honest miss |
| ----------------------- | --------- | ----- | ------------------- | ----------- |
| position only           | 1 to 6    | 12    | 18                  | 0           |
| position only           | 7 to 9    | 3     | 12                  | 0           |
| quote only, first match | 1 to 6    | 30    | 0                   | 0           |
| quote only, first match | 7 to 9    | 13    | 2                   | 0           |
| quote with neighbors    | 1 to 6    | 30    | 0                   | 0           |
| quote with neighbors    | 7 to 9    | 13    | 0                   | 2           |

How the judging was done, so it can be argued with:

- The truth is where the paragraph with those words is, and a copy under "Appendix" counts as a copy. This is a rule
  written by the builder, not a fact in the input.
- "Not on the board" counts as right when the words are not there. This is generous: it is 14 of the 43 rights for
  the quote strategies. The handle cannot tell "removed" from "reworded", and it does not claim to.
- Quote only at revision 8 picked the first of two and happened to pick the original. It is counted wrong and
  confident because it did not say there were two.

The smallest cases:

- Wrong and confident (position): the suggestion handle says "paragraph 2" at revision 1. Paragraph 2 there is
  "Open: who reviews the release?".
- Wrong and confident (quote only): the storage handle at revision 8 says "paragraph 3" and is silent about
  paragraph 5.
- Honest miss (quote with neighbors): the same handle at revision 8 says "cannot tell, it is at 3 and at 5".

## Where the dream broke

1. **The selector cannot tell a suggestion from an accepted change.** Steps 0 and 1 have the same `exact`. They
   resolve to the same paragraph at every revision from 3 on. Only `kind` tells them apart, and `kind` is copied from
   the log. Without the log there is no answer to questions 1 and 2.
2. **Twice means stuck.** At revision 8 both storage handles give up. The neighbors had already changed at revision
   7, so prefix and suffix could not pick one. A person would guess the one outside the appendix. The handle cannot.
3. **The answered question has no text to point at.** At revision 6 the question is replaced in the same revision,
   so the handle for "answered" was made from revision 5 and resolves to "not on the board" from then on. It does not
   lead to the answer "Review: ada reviews the release.". The link from question to answer is only in the log's note.
4. **"Open" was read off the log's kinds**, not off the board. The line that starts with "Open:" was found by no
   rule here.
5. **The counts look good because the input is kind.** No paragraph is reworded and no two different paragraphs
   share words until revision 8. One changed word would turn "right" into "not on the board".

## What it needs from Program v1

Reading here was shallow: the brief's summary of `lab/findings/v1/candidate2/` (a program has inputs, reads, events
and a saved record of every step with a message id) and the header comments of `kalfa.ts` and `Fold2.ts`. Nothing
was built on it.

Yes, "the exact moment" could be a step's id in such a record, and that would be better than a text selector for the
moment itself. In this demo the `step` field is already that: the index of the log entry. A step id gives three
things a selector cannot:

- It names the act, not the words. "Accepted by ben" is one step, even though the words were on the board before.
- It does not go stale. A step in a saved record stays where it is when the paragraph moves, doubles or goes.
- It orders things. "What is open at revision 6" is "suggestions with no accepting step before step N".

What a step id does not give is the place on the board today. For that the paragraph needs its own id that lives
through moves and copies, or the handle falls back to a quote and can miss. So the ask of Program v1 is small: let a
reader get a step by its id with its inputs, and let an event name the thing it acted on by an id, not by its words.
How sure: medium, since the candidate's code was not read in full.

## What this cannot tell us

- Whether people prefer a handle to a written handoff. The actors here are scripted.
- Whether the W3C text says what is written above. It was not read today.
- How the handle does with reworded text, long documents, or character spans inside a paragraph.
- Whether a newcomer can read the handle. It is JSON, and no person was shown it.
- Whether the skeptic's handoff with plain links does as well. That work was not seen.
