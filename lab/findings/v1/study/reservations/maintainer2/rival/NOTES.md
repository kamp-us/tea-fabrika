# Notes: the waiting list on the rival version (second maintainer)

## First wrong assumption

I assumed that adding a field to the model, with a value for it in `init`, was enough for a record that the old
program saved. It was wrong: `init` only fills a new record. A record saved before the change has a `model` with no
`lines`, and the program refuses to open it.

## First run of the checks, before any fix

- Committed as `first attempt, rival`.
- 16 of 33 passed, 17 failed. Failed: the client across the change at 7 of 10 values of `n` (all but 0, 1 and 40),
  and all 10 change checks. The 13 start checks passed.
- Every failure was the same one, at open:
  `the saved value of "model" does not fit its schema: SchemaError(Missing key at ["lines"]). A new field? Give it a default with Schema.withDecodingDefaultKey. ...`
- The type check was clean on that state.

## Tries: 3

1. The first attempt above.
2. `Schema.withDecodingDefaultKey(() => [])`, as the error message said. Same 17 failures, and now a type error: the
   function wants an `Effect`, not a plain function. The message names the function, not its argument.
3. `Schema.withDecodingDefaultKey(Effect.succeed([]))`. 33 of 33, type check clean.

## Counts

- Lines: 54 added, 12 removed in `change.diff`. Of the 12 removed, 3 are import paths (my folder is one level deeper).
- Files touched: 2. `reservations.ts` has all of the change. `open.ts` has only its two import paths.
- Outside the program: nothing. No change to the `open` logic, a library or the API.

## What I read outside the author's folder, and why

- Nothing new for this version. The port, the spec, the client runner and the check names were read for the first
  version.
- I did not open `lab/findings/v1/rival/`. The error message at open and one compiler error were my only guide to
  the API.

## The author's code and notes

Helped:

- The `open.ts` turns any tagged failure into a reply with no list of names. `Free` and `Yours` needed no edit there.
- "A handler must return no `model` and no `events` when nothing changes". I used it for a repeated `wait`.
- `holdOf` as the one way to find a hold, and removal by identity. I copied both for the line.
- A failure with no fields has no `data` key. The checks accept it.

Hurt:

- Nothing wrong. One cost of the shape: every handler names the whole model when it returns one, so `claim` had to
  pass `lines` through although the change is not about `claim`. I did not test if a part of the model is accepted.

## The API

Helped:

- The message at open said what was wrong and named the fix. Without it this would have been a long search.
- A handler is a pure step that returns the new model, the answer and the events together. `freed` then `promoted`
  is one list, and "one promotion for each cancel that worked" is plain to see.
- The reply of each message id is kept for me, also across the change of program.

Awkward API:

- The whole model is one saved value with one schema. So one new field makes every old record unreadable until the
  field has a decoding default. This was the cause of all 17 first failures.
- The default is given as an `Effect`, and the message does not say so. One wasted try.
- Question arguments are typed by hand (the author said so too). I wrote `typeof Slot.Type` for `waiting`.

Missing feature: none that I met. Author's mistake: none. Wrong check: none.

## Decisions

Same as on the first version: one list for all slots, oldest first. `wait` on a closed hour gives `Free`. The promoted
person leaves the line of that slot only. Not tested beyond the tester's checks: a kill in the middle of a cancel.
