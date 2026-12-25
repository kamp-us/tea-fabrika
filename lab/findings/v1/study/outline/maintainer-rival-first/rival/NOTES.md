# Maintainer's notes: a remove can be taken back, on the rival

Plain facts. This was the FIRST of the two versions I changed.

## Result

- First run of the checks, before any fix: all green. 134 of 134 tests: the client across the change at all 41
  points, 56 change checks (19 of the change, 37 start checks run again), 37 start checks.
- Tries: one. The state of that run is the commit `first attempt, rival`. The program has not changed since.
- `npx tsc --noEmit -p findings/v1` was clean, also on the first run.
- No check was found wrong.
- I read the checks BEFORE I wrote the change. So a green first run says less than it would from the change text alone.

## My first wrong assumption

No run proved an assumption wrong. The nearest thing: I took it that a new part of the saved model must be marked
optional, with `gone = []` at each place that reads it, because that is the only form `Machine.ts` shows (it does so
for the libraries). That works. It is not the only way: when I tried a plain required key later, the kernel's
refusal named a neater one, `Schema.withDecodingDefaultKey`. I left my form in place and did not try the other.

## What I changed

- Files touched: 3 of 3 (`program.ts`, `tree.ts`, `open.ts`).
- Lines: 81 added, 16 removed. By file: `program.ts` 58 and 11, `tree.ts` 18 and 0, `open.ts` 5 and 5.
- Of these, 6 lines on each side only fix a path, because this copy sits one folder deeper. They are not part of
  the change.
- Not the program itself: `open.ts` needed one word, `NotTop` in its list of declared failures. No library and
  nothing of the API was touched.
- The model has one new key, `gone`: the removed branches, oldest first, each with its items and its old position.

## A probe, after the green run

I made `gone` a required key with a first value in `init`, and ran the checks again. 58 of 134 failed. Every
old record was refused at open, with nothing lost and a clear message: the key that is missing, and the two ways out
(a default, or a migration). I put the optional key back.
So a new key in the author's own model does NOT get its first value from `init` on an old record. The API fills in a
missing slice of a library, and not a missing key of the author.

## What I read outside the author's folder, and why

- `rival/Machine.ts`: what a handler gives back, and whether a key missing from an old record is filled in.
- `test/kit.ts`: `open.ts` imports it.
- The client's `run.ts`, the tester's `checks.ts` and `REPORT.md`, both test files next to them: to run them.
- The first 60 lines of `rival/Undo.ts`, after the work was done: to see if the undo library could have done it. I
  judged that it does not fit: it takes back whole edits of a key, and this change needs one branch back while later edits
  stay. I did not try it.

## What the author did that helped

- `tree.ts` is pure functions over plain data. `below` gave the whole branch in the right order, and `place` put its
  top back. The restore itself is about ten lines on top of these.
- The order of siblings is the order of the list and `at` is never saved. So there were no positions to repair.
- The note "a new failure must be added in three places" named the one trap (`DECLARED` in `open.ts`). I would
  have found it only from a red check.
- The next id is a counter of its own, so a restored id cannot clash.

## What the author did that hurt

- The `DECLARED` list itself. It repeats names the program already declares.
- Small: the first item of a branch is its top only by a rule in a comment, since `below` gives a flat list. This
  is my choice, built on the author's helper, and it cost one cast (`as`) in `tree.ts`.

## What in the API helped

- One handler, one place: the check, the new model, the answer and the event of `restore` stand together.
- A handler gives the whole next state in one value, so a branch cannot leave `gone` and miss the tree.
- A message sent again is answered from the record. I wrote nothing for that, and nothing for the lost replies.
- Refusing an old record that does not fit, with the fix in the message.

## The four kinds of trouble, apart

- Missing feature of the API: none that stopped me. A default for a new key of the author's model is not shown in
  `Machine.ts`, and `make` takes no migrations. A change of an old key's shape would need one. This change did not.
- Awkward API: `Machine.ts` says nothing about old records and the author's own keys. You learn it from the refusal.
- An author's mistake: none found.
- A wrong check: none found.
