# review-q3: two tasks with the same words, told apart after a move

Expected before reading: at least one probe's expected result was copied from what the code did, not derived from
the spec, and the `RESULTS.md` row claims more than the probes show.

## The answer

**The row stands, with one word to change: say "level d of the taught move", not "the best taught move".** No probe
ranks the levels, so "best" is the director's word, not a finding. "Lacks" is right: an item is a bare string.

## Each probe

- **q3-example: weak, the conclusion is right.** Tests 1 and 2 are marked "seen" and pin what the code did, which
  the note says openly. Test 3 (`same-words.test.ts` line 39) is the only "wanted" test. It fails because two equal
  strings in an array are equal, whatever `runId` does. So it tests the data shape, not the code: no string list
  could pass it. That does prove "a task is a bare string", which `skeptic/command.ts` and the `List` type show
  directly. It does not show a behavior a person would see go wrong. The expectation itself follows from the
  question, not from the code. The first guess (ids exist) was wrong and the note says so.
- **q3-control: sound.** It imports no lab code and reads only `study/futures/teach/input.json`. The expected ids
  `[3, 5, 2]` (`control.test.ts` line 60) follow from the input order and the two moves, I checked by hand. The
  second test shows words alone cannot tell which twin moved. It only moves across sections. It does not move a
  twin out and back, or reorder inside one section, though an id plainly covers both.
- **q3-counter: sound on its main case, wrong on case 3.** Case 1 (`counter.test.ts` lines 23 to 27) is real. The
  code follows its own stated rule (`builder/teach.ts` `alreadyDone`: the cut text is last in the pasted section),
  and the rule is wrong when a twin still waits in `inbox`. Level c moves that twin on the same input (line 30),
  which backs the reading that a move was owed. Case 3 (lines 35 to 40) is not a break. Its list `gone` is exactly
  the study's own variant "target moved already" in `builder/teach.ts`, where the decided right answer is "already
  done". The note calls a refusal "the honest answer" with no spec behind it. With bare strings, "the waiting twin
  was deleted" and "the task was moved before" are the same list, so the code cannot be faulted there. The
  director's row does not cite case 3, so the row is not hurt. Case 4 (lines 42 to 50) tests a helper written in
  the test, not lab code. It restates the example's point.

## The director's row against the probes

- "The code can refuse to choose": shown, example tests 1 and 2.
- "After a move nothing says which one it was": shown by the type, example test 3 and counter case 4.
- "An id given when the task is made: holds": shown, control test 1.
- "Says already done for the twin that still waits": shown, counter case 1. "Best" is not shown.
- The top claim, "every plain control got its behavior with a few lines", holds for this row.

## What ran

From `lab/`, after `npm install` and the four setup scripts (the root `pnpm install` was skipped for time):

```sh
npx vitest run findings/v1/late/q3-counter findings/v1/late/q3-example findings/v1/late/q3-control
```

Seen: 3 files, 9 tests, 8 passed, 1 failed. The one failure is `q3-example/same-words.test.ts` line 39, "expected
[ …(2) ] to not deeply equal [ …(2) ]". That matches all three notes: example 2 of 3, control 2 of 2, counter 4 of 4.
I also read `builder/teach.ts` (`alreadyDone`, the variants table) and checked the control's ids by hand.

## What this review cannot show

It cannot show that an id on each item would fix level d in the lab's code, or that level d is the best level:
nobody built the first, and I did not check the second.
