# Skeptic report: can a saved command beat "teach by doing it once"?

## The answer

Yes, on this input the plain saved command sets a bar a taught move can tie but not beat. The one line
`move "book the room" from "inbox" to "today"` gets the right outcome on all six variants: 0 wrong edits, 3 points,
which is the floor (three variants need a refusal, and each refusal costs one step-in). By the test fixed first in
[`TEST-FIRST.md`](./TEST-FIRST.md), a tie counts as "a taught move is no better than a saved command".

The second control shows where the danger is. The same move kept by ids and places makes one **silent wrong edit**: 23
points. That control is also what a literal replay of the five demonstrated steps would do. So the builder's demo is
only as good as its step from "section 1, item 2" to "the item named 'book the room' in 'inbox'". That step is the
whole claim. How sure: high for these six variants (the runs are exact and repeatable), low for anything about people.

## The counts

Run `node findings/v1/study/futures/teach/skeptic/replay.ts` from `lab/` to print every list before and after.

| Variant              | Right outcome | Text command               | Points | Id command                       | Points |
| -------------------- | ------------- | -------------------------- | ------ | -------------------------------- | ------ |
| control              | move          | right (moved)              | 0      | right (moved)                    | 0      |
| order                | move          | right (moved)              | 0      | **WRONG EDIT**, silent           | 11     |
| duplicate label      | refusal       | right (refused)            | 1      | move when a refusal was right    | 4      |
| target removed       | refusal       | right (refused)            | 1      | right (refused)                  | 1      |
| target moved already | nothing to do | right (said nothing to do) | 0      | refusal when a move was possible | 3      |
| renamed              | refusal       | right (refused)            | 1      | move when a refusal was right    | 4      |

| Control      | Right | Wrong edits | Refusals | Times a person steps in | Points | Cost up front |
| ------------ | ----- | ----------- | -------- | ----------------------- | ------ | ------------- |
| text command | 6 / 6 | 0           | 3        | 3                       | 3      | 1 line        |
| id command   | 2 / 6 | 1           | 2        | 5                       | 23     | 1 line        |

A step-in costs 1 point and is inside the points shown. The demonstration costs 5 steps by hand up front.

### The id command's smallest wrong edit

In "order", inbox holds "book the room", then "reply to dana". Place 2 is now "reply to dana". The command moved it to
"today" and reported "moved". One item in the wrong section, no error, nothing to make a person look. It is the worst
kind by the test: wrong and silent.

The text command has no wrong edit on these variants.

## The rules each command follows

Text command ([`command.ts`](./command.ts), `runText`):

- A label that is there twice: refuse, because the command does not say which one.
- A label that is not there (renamed or removed): refuse and name the label.
- The item already last in the target and not in the source: nothing to do.
- The item missing otherwise: refuse and name the item.
- The item in the source more than once: refuse.

Id command (`runId`). It holds no text, so it cannot check any:

- A section id that is not there: refuse. A place with no item: refuse.
- Already in place, or a renamed label: it cannot tell. It moves whatever is at the place.

## What result of the builder's would beat the control, and what would not

Would not beat it:

- A taught move with 6 of 6 right and 3 points. That is a tie, and the command exists today.
- A taught move that is right on these six because its matching rule was written knowing the six. The rule must come
  from the one demonstration and nothing else.
- Any taught move with one wrong edit. No ease up front buys that back.
- A taught move that asks "by name or by place?" while being made. That question is the one line, asked another way.
  It may still be a kinder way to write the line, but it is not learning from one showing.

Would beat it:

- A total below 3 with no wrong edit. On this input that needs a right refusal turned into a right move without a
  guess, and my test says that cannot happen: in "renamed" and "duplicate label" the meaning does not pick a section.
  So on points, the builder cannot win here. The honest best is a tie.
- Winning the tie-break: the same 3 points, made by a person who could not have written the line. Five steps that
  anyone can do against one line that needs the command's words. This is the only real opening, and no scripted run
  can measure it.

Where a demonstration could be right and a command wrong:

- When the move has no words yet. A command needs a `move` verb that someone already built. A demonstration can record
  an edit nobody named. This study gives both sides the verb, so it does not test this.
- When the person cannot say what they meant but can show it. The demonstration carries facts the line leaves out
  ("at the end", which the line only implies).
- The same richness cuts the other way. One showing fits many meanings: the second item, the last item, the item named
  "book the room", the item after "reply to dana". One example cannot pick. The line picks by being written. The
  "order" variant is exactly where "second item" and "the named item" come apart, and the id command shows the cost.

## Choices I made, noted

- Sections keep their ids across variants, and the new "today" gets id 4. If ids are really places in the list, the
  id command gets worse, not better.
- "Renamed" is scored as a refusal being right. A reader who thinks moving into "now" is right would give the id
  command 0 there in place of 4 (19 points total) and the text command 3 in place of 1 (5 points total). The text
  command still wins and still has no wrong edit.
- The "already in place" rule is one an ordinary careful programmer may or may not write. Without it the text command
  refuses there: 6 points, still 0 wrong edits.

## What this cannot tell us

- Scripted actors cannot show what people prefer. Whether five steps by hand feel easier than one line, and whether
  people trust a move they showed more than one they wrote, needs people.
- Six variants on one three-section list. No long lists, no near-same item text, no two changes at once.
- One kind of move. Nothing here covers moves with a condition or a repeat, where a line gets hard to write.
- I wrote the test and the control. The right outcomes are my reading of what the person meant, fixed before the
  code, but still one reading.
- I did not see the builder's demo, so nothing here scores it.
