# Maintainer's notes: the waiting list on the rival's version

## Facts

- First wrong assumption: I thought a new key in the model (`waits`) would need a default or a migration hook from
  the API for the old saved record to open. I looked for one in `Machine.ts` and found none for the author's own
  keys (only libraries get a missing slice filled). I did not test whether a plain new key breaks an old record: I
  declared the key with `Schema.optionalKey` and read a missing line as empty. So the assumption was never proven
  wrong by a red run. It cost one read of the API.
- First run of the checks, before any fix: 24 of 24 passed (1 client test over all 41 switch points, 10 change
  checks, 13 start checks). `tsc` was clean. That state is the commit `first attempt, rival`.
- Tries: one.
- Lines: 51 added, 6 removed (`change.diff`). Of these, 2 added and 2 removed in `open.ts` are import paths only,
  and 1 and 1 in `reservations.ts` is an import path.
- Files touched: `reservations.ts` (the program). `open.ts` is a copy with longer import paths and no other change.
- Touched outside the program: nothing. No change to the `open` logic, no library, no change to the API.

## What I read outside the author's folder, and why

- `port.ts` and `SPEC.md`: the task.
- `rival/Machine.ts`, about 110 lines of 336 (`Next`, `Input`, `model`, `make`): to learn if a handler may give
  two events in one step, and how the saved model is decoded when a key is new.
- `client/run.ts` and `client/client.test.ts`: the shape of `playAcross` and its result.
- `tester/checks.ts` (the last 15 lines) and `tester/controls.test.ts` (the top): how to call the checks. I did not
  read the bodies of the checks before my first run.

## The author's code and notes

- Helped: the header line "To change a rule, change the handler of its input. To add a question, add an output" was
  true. The warning "return no `model` and no `events` when nothing changes" gave the repeat `wait` at once. `holdOf`
  as the one way to find a hold made the new `lineOf` its twin.
- Helped: `open.ts` checks inputs and questions against the declaration, so `wait` and `waiting` reached the port
  with no change to the adapter. A failure with no fields (`Free`, `Yours`) already came out as `{ tag }`.
- Hurt: nothing. The warning about removal by identity did not bite: promotion swaps the hold in place.

## The API

- Helped: a step returns the model keys that change, the answer and a list of events together. So the cancel and
  the promotion are one step, `freed` then `promoted` in order, and the replay of a message id is the kernel's work.
  One promotion for each cancel that worked needed no code of mine.
- Helped: events are declared in one map. `promoted` was one line.
- Missing feature: no stated way to add an author's key to a model that has a saved record. `optionalKey` works, but
  the handler then meets `undefined` and writes `waits ?? []` in three places.
- Awkward: none met in this change.
- Author's mistake: none found.
- Wrong check: none found.

## What this cannot tell

- Whether a plain required new key would have failed on the old record. I did not try it.
- One change, one maintainer, a short clock (the whole version took a few minutes).
