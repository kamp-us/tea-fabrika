# Notes: the change on the rival's build inbox

**The answer.** The unchanged client works at all 41 switch points. All 65 change checks and all 56 starting checks
pass. Tries: one. Nothing outside the program was touched.

## First run and tries

- First run of the checks, before any fix: 162 of 162 tests passed (41 client, 56 start, 65 change). `tsc` was clean
  the first time too. That state is the commit `first attempt, rival`.
- Tries: 1. The program was not edited after that commit.

## My first wrong assumption

No run proved an assumption wrong. The nearest thing is a doubt that turned out to be empty: I thought the kernel
might refuse a saved model with a new shape, or ask for a version or a migration step. The author's notes say
"I did not test a change of the saved shape", and nothing in `rival/Machine.ts` says what happens. A schema default
for the missing key was enough.

## Size

- `inbox.ts`: 96 lines added, 14 removed.
- `open.ts`: 3 added, 3 removed. All three are paths, because my copy sits one folder deeper. The bridge has no change.
- Files touched: 2, and 1 of them for the change itself. `change.diff` also shows the one import path in `inbox.ts`.
- Not the program: nothing touched. No library, no API, no kernel, no logic in `open.ts`.

## What I read outside the author's folder

- The brief, the spec, the change, the port, `client/run.ts`: told to, or needed to run it.
- `rival/Machine.ts`, whole: to see how an input, an output and a stored model are declared, and whether an old model
  is decoded through the new schema. The author's folder does not say.
- The first 110 lines of `rival/pages.ts`: a second example. It was not needed.
- `test/kit.ts`: `open.ts` imports it. It was not needed for the change.
- The type declarations of `effect`'s `Schema`, by `grep`: to find the name of the default for a missing key.
- `tester/checks.ts` in parts and the tester's `REPORT.md`, before I wrote code. My `grep` for "attempt" also showed
  about 20 lines of the tester's `core.ts`, which is a finished model of the change. The brief allows `checks.ts` and does
  not name `core.ts`. I took no code from it, but I did see it, so the first run is not a blind one.

## Decisions the change left to me

- A person's build that waits again can be closed by anyone. The spec says "a waiting build can be closed by
  anyone", and its table says `NotYours` when someone else took it. For a held build that waits, the two disagree. I
  kept the author's code, which looks at the state `taken`. No check looks at this.
- A result with an attempt that does not exist (0, 1.5, above the newest) is `Stale`. No check looks at this.
- On a closed build, the repeat of an old outcome is `Closed`, since `Stale` and its exception come after `Closed`.

## The author

Helped:

- The header of `inbox.ts` says where a field, an input and a question go. It was right.
- The notes warn that a new field must be optional for old records, and that a question is added in two places. Both
  were needed. I tested the first: with the default taken out, 49 of the 162 tests fail.
- The failures are checked in the spec's order, one line each, so `Stale` had one clear place.

Hurt a little:

- `Build` was both the stored shape and the answer of the question `build`. A new stored field would have leaked into
  an old answer, so I split it in two (`Shown` and `Build`). This is an ordinary choice, not a mistake.
- `result` set the state to `ready` outright. It was right for the starting behavior. It is the one line where a
  holder could be lost without a type error.

## The API

Helped:

- One state value and pure handlers. The whole change is one new field, one new input and one changed input.
- The new stored field took one line, and old records need no other step.
- Replies are kept by the kernel, so the lost reply and the `reopen` in the middle needed no code at all.

Hurt:

- The answer of an output is not checked or trimmed by its schema when it is read this way (`inbox.read`). I had to
  drop the new field by hand. The type checker does not catch it if you forget.

## The four kinds of trouble

- A missing feature of the API: an output's argument has no schema, so `attempts` is written in `outputs` and again
  in `questions`. This is the author's finding too, and it cost one line.
- An awkward API: outputs do not trim to their schema, as above.
- An author's mistake: none found.
- A wrong check: none found.
