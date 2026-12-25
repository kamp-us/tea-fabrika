# Notes: the change on candidate 2's build inbox

**The answer.** The unchanged client works at all 41 switch points. All 65 change checks and all 56 starting checks
pass. Tries: two. Nothing outside the program was touched.

## My first wrong assumption

I assumed that a read's answer is cut down to its `success` schema. I changed the `build` question's schema to leave out
the new stored field, and left its handler alone. The field `earlier` came out to the caller. A read's answer is not
cut down to its schema.

I made this mistake because I edited before I read the API. I printed `candidate2/kalfa.ts` in the same command that
made the edit, so I had not read it when I wrote the code. On the rival's version I had read the API first.

## First run and tries

- First run of the checks, before any fix: 85 of 162 tests failed, 77 passed. By part: 28 of 41 client tests, 26 of 56
  starting checks and 31 of 65 change checks failed. `tsc` was clean. That state is the commit
  `first attempt, c2`.
- All the failures I looked at had the same cause, the extra `earlier` in the answer of `build`. One fix turned all 85
  green, so there was no second cause.
- Tries: 2. The fix is six more lines in one read handler.

## Size

- `contract.ts`: 36 lines added, 9 removed. `program.ts`: 58 added, 8 removed. Together 94 and 17.
- `open.ts`: 3 added, 3 removed. All three are paths, because my copy sits one folder deeper.
- Files touched: 3, and 2 of them for the change itself.
- Not the program: nothing touched. No library, no API, no kernel, no logic in `open.ts`.

## What I read outside the author's folder

- `candidate2/kalfa.ts`, whole, and `candidate2/view-argument.patch`. The patch was not needed.
- Nothing else that is new. The spec, the change, the port, the client, the checks and the tester's report were known
  from the first version, and so were the 20 or so lines of the tester's `core.ts` that a `grep` showed me.

## Decisions the change left to me

The same as on the rival's version, so that the two can be compared:

- A person's build that waits again can be closed by anyone. The author's `close` looks at `by` and not at the state, so
  it would have said `NotYours` with no error from anything. I changed that one condition. The rival's author looked
  at the state, so there it came out this way with no change. The spec can be read both ways here, and no check looks.
- A result with an attempt that does not exist (0, 1.5, above the newest) is `Stale`.
- On a closed build, the repeat of an old outcome is `Closed`.

I sent one short list of messages with the first two cases to both changed versions, by hand. The answers were the same.
I did not try the third case.

## The author

Helped:

- The header of `contract.ts` says how to add an input, a question and an announcement. It was right.
- The note at the top of `open.ts` says a new input, question or announcement needs no change there. It was right.
- The notes say that a new failure class with no fields has no `data`. So `Passed` needed no thought.

Hurt a little:

- `Build` was both the stored shape and the answer of the question `build`, as in the rival's version. The comment says
  so plainly. It is an ordinary choice, not a mistake.
- `result` set the state to `ready` outright, as in the rival's version.
- `close`, `take` and `snooze` work out "someone else has it" from `by` alone. That was the same as the state before the
  change, and is not after it.
- The notes say nothing about a new stored field on old records. The rival's notes do.

## The API

Helped:

- The declaration is a file of its own. The new input, question, failures and announcements read as a list.
- A question's argument has a schema and is checked by the API. `attempts` is declared once.
- The new stored field took one line, and old records need no other step. With the default taken out, 49 of the
  162 tests fail, the same count as on the rival.
- Replies are kept by the kernel, so the lost reply and the `reopen` in the middle needed no code.

Hurt:

- A read's answer goes out with fields that its schema does not name. The type checker says nothing, since a wider
  object fits a narrower type.
- One new input is written in two files, and each new failure is also added to an import list.

## The four kinds of trouble

- A missing feature of the API: none that this change met.
- An awkward API: a read declares its answer's shape and does not hold to it. This cost my one failed try.
- An author's mistake: none found.
- A wrong check: none found.
