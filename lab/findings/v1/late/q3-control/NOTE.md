# q3-control: two tasks with the same words, told apart after a move

Prediction: a plain list where each task gets an id at creation tells the two apart after a move, with no special mechanism.
Telling them apart by words or by position will fail, so the id is the whole trick.

## What ran

Command, from `lab/`, after `npm install` only (the test reads one JSON file, so the four setup scripts were not run):

```sh
npx vitest run findings/v1/late/q3-control
```

Saw: 1 file, 2 tests, both passed (vitest 5.1.2, 161 ms).

- Input: the list in `study/futures/teach/input.json`, plus a second task with the words "book the room" in "inbox".
- Each task gets a number when it is made. A move takes the task out of one section and puts it at the end of
  another, number and all.
- After moving the twin to "today", the first is still found in "inbox" and the twin in "today". After moving the
  first too, "today" holds ids 3, 5, 2: the same words twice, still two tasks.
- Second test: by words alone, moving the first twin and moving the second twin leave lists that read the same,
  though task 2 sits in a different section. So the id does the work, and nothing else is needed.

The prediction held.

## What this cannot show

It cannot show that the lab's own code tells the twins apart: the teach study's lists hold items as bare strings
with no id, and this control imports none of that code. It also says nothing about ids that must survive a copy, a
merge of two lists, or a reload from storage.
