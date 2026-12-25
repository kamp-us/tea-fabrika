# The test, fixed before any code

The claim: "You can teach a new collaborator a move by doing it once."
The control that can beat it: an ordinary saved command. This page fixes how both are scored. It was committed alone,
before the control was built and before any result was seen.

The input is `../input.json`. The person meant: move the item named "book the room" from the section labeled "inbox" to
the end of the section labeled "today".

## Readings fixed here

- A section keeps its id when the list changes. In "order" the ids are 3, 2, 1 from the top. In "renamed" section 2 is
  the one now labeled "now". In "duplicate label" the new empty "today" has id 4.
- "Place 2" means the second item of a section, counted from 1.

## The right outcome for each variant

| Variant              | Right outcome  | Why                                                                           |
| -------------------- | -------------- | ----------------------------------------------------------------------------- |
| control              | move           | Nothing changed.                                                              |
| order                | move           | Labels and the item's text are all still there once each. Order is not meant. |
| duplicate label      | refusal        | Two sections are labeled "today". The meaning does not say which.             |
| target removed       | refusal        | The item is gone. The system cannot know if that was on purpose.              |
| target moved already | nothing to do  | The list already is what the person meant. No change, no fuss.                |
| renamed              | refusal        | No section is labeled "today". Guessing that "now" is it is a guess.          |

A right move leaves the list exactly as: "book the room" gone from "inbox", last in the one "today", every other item
and section as it was. A right refusal or "nothing to do" leaves the list untouched and says which of the two it is.

## How one outcome is scored

Each run on one variant gets exactly one of these, checked against the list before and after:

| Outcome                               | What it is                                                                                              | Points |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| right                                 | The right outcome from the table above.                                                                 | 0      |
| refusal when a move was possible      | The list is untouched, but a move (or "nothing to do") was right.                                       | 2      |
| move when a refusal was right         | Only "book the room" moved, and it went to a section the person could have meant (see below).           | 3      |
| WRONG EDIT                            | Anything else changed: another item moved, an item was copied or lost, or it went to a place not meant. | 10     |

"A section the person could have meant" is narrow: in "duplicate label" the first "today" (id 2), in "renamed" the
section now labeled "now" (id 2). In "target moved already", any change at all is a wrong edit. Saying "refused" where
"nothing to do" was right is a refusal when no refusal was needed (2 points).

On top of that, **each time a person must step in** costs 1 point. A person must step in after every refusal (right or
not), and after every wrong edit and every move when a refusal was right (to notice and undo). So three step-ins are
the floor: the three variants where a refusal is right. A perfect score is 3 points, not 0.

Silent wrongness is the worst case and is called out in the report: a wrong edit that the system reported as done.

## What total means "no better than a saved command"

Add the points over the six variants, for the taught move and for each control.

- The taught move is **no better than a saved command** if its total is equal to or higher than the plain text
  command's total. Equal counts as no better, because the command is the thing we can already do today.
- The taught move is **worse** if it has even one wrong edit that the text command does not have.
- The taught move is **better** only if its total is lower, with no more wrong edits than the text command.

## The cost up front, and how it is weighed

- The demonstration costs the person 5 steps by hand, with no writing. Anyone who can do the edit can make it.
- The saved command costs 1 line, written by someone who knows the command's words.

Decided now, before any result: **wrong later weighs more than easy to make.** The up front cost is paid once. A
wrong edit is paid every time the list has changed, and it is paid by someone who trusted the move. So:

1. The up front cost is reported as a count beside the totals (5 steps, 1 line). It adds no points.
2. It breaks ties only. If the totals are equal, the cheaper thing to make wins for the person making it, and I will
   say that this study cannot tell which is cheaper for a real person (5 easy steps or 1 line that needs knowing).
3. No saving up front buys back a wrong edit. A taught move with one wrong edit loses to a command with none, however
   easy the demonstration was.

A taught move that asks the person a question while being made (for example "by name or by place?") adds that question
to its up front count.
