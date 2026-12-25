# q3-counter

Prediction: two tasks with the same words are told apart after a move only if each has its own id.
I expect a break when identity is the words or the place: move one twin onto the other twin's old place, or both in one step.

## What I ran

From `lab/`, after `npm install` and the four setup scripts:

```sh
npx vitest run findings/v1/late/q3-counter
```

Seen: 1 file, 4 tests, all pass. Each test pins a break as it is today.

## The smallest input that breaks it

Start from the study's list. One "book the room" was moved to the end of `today` before. A second task with the
same words still waits in `inbox`:

- inbox: "reply to dana", "book the room"
- today: "write the report", "book the room"

What happens on the code in `study/futures/teach/`:

1. Level d of `builder/teach.ts` says "already done" and changes nothing. It takes the moved twin for the waiting
   one. The waiting task never moves.
2. Level c and the skeptic's text command do move the waiting twin on this input. So the break is in the
   "already done" check, not in the move.
3. Delete the waiting twin from `inbox`. The text command (`skeptic/command.ts`, `runText`) now says "nothing to
   do", and level d says "already done". Both read the other twin as this one. The honest answer is a refusal.
4. Two twins side by side in one section: moving the first or the second gives the same list. No reader of the
   list can say which one moved.

The cause is the same in all four: an item is only its words. Nothing in the list or the recording names one twin.
My prediction held for identity by words. I did not need the "move onto the old place" case.

## What this cannot show

It cannot show that item ids fix it: the study's lists have no item ids, and I added none and tested no fix.
