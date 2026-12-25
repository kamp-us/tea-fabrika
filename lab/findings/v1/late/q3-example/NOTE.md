# q3-example: two tasks with the same words, one moved

Prediction: the lab's teach code keys each task by an id, not by its words, so after one is moved the two are
still told apart. I expect one small example on that code to pass.

## What ran

Command, from `lab/`, after `npm install` and the four setup scripts:

```sh
npx vitest run findings/v1/late/q3-example
```

Seen: 1 file, 3 tests, 2 passed, 1 failed. The failure is the wanted behavior. It shows the gap.

- Passed: `runText` in `study/futures/teach/skeptic/command.ts` refuses when the words are in the section twice.
  It says `"book the room" is in "inbox" 2 times`.
- Passed: the taught move at level c in `study/futures/teach/builder/teach.ts` says "could not" on the same input
  and changes nothing.
- Failed: the first of the two tasks is moved out with `runId` and then back to the end. The two have swapped
  places, but the list is deep-equal to the start (`expected [ …(2) ] to not deeply equal [ …(2) ]`).

## What this means

The prediction was wrong. In the teach code a task is a plain string. Sections have an id, tasks do not. So the
code can refuse to pick between two tasks with the same words, or pick one by place, but once one is moved
nothing records which one it was. Telling them apart needs an id on each task, which this code does not have.

## What this cannot show

It cannot show that a task id would be enough, or how other lab code outside `study/futures/teach/` treats
two tasks with the same words: one input, one folder, no id tried.
