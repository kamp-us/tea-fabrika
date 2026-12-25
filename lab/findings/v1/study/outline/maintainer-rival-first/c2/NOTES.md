# Maintainer's notes: a remove can be taken back, on candidate 2

Plain facts. This was the SECOND of the two versions I changed. I knew the change and the checks by then.

## Result

- First run of the checks, before any fix: all green. 134 of 134 tests: the client across the change at all 41
  points, 56 change checks (19 of the change, 37 start checks run again), 37 start checks.
- Tries: one. The state of that run is the commit `first attempt, c2`. The program has not changed since.
- `npx tsc --noEmit -p findings/v1` was clean, also on the first run.
- No check was found wrong.
- As with the first version, I had read the checks before I wrote the change.

## My first wrong assumption

No run proved an assumption wrong. The nearest thing: coming from the first version, I expected the author's `below`
to give the items of a branch. Here it gives only their ids, and not the top's own. I saw it while reading, and
wrote `branchOf` for it.
One assumption I did not look up and that held: a new `State` on an old record starts from its `defaultValue`.

## What I changed

- Files touched: 3 of 3 (`outline.ts`, `tree.ts`, `open.ts`).
- Lines: 74 added, 7 removed. By file: `outline.ts` 45 and 5, `tree.ts` 27 and 0, `open.ts` 2 and 2.
- Of these, 4 lines on each side only fix an import path, because this copy sits one folder deeper. They are not
  part of the change. So `open.ts` has no real change at all.
- Not the program itself: nothing. No library and nothing of the API was touched.
- There is one new `State`, `gone`: the removed branches, oldest first, each with its top, its old position and the
  items below.

## A probe, after the green run

I left `NotTop` out of the author's `Failure` union, as a person might. The type check stayed clean. Five change checks
failed: `send` threw a schema error in place of giving the failure. I put it back.

## What I read outside the author's folder, and why

- `candidate2/kalfa.ts`: to see how a question is declared and wired. The author's code already showed it.
- The names exported by the kernel's `State.ts` (one search, not the file): to see how to read and write a state.
- `test/kit.ts`, the client and the checks: read already for the first version.

## What the author did that helped

- The header of `outline.ts` says how to add an input and a question. That was right, and was all I needed.
- `tree.ts` is pure functions over plain data. `place` put the top of the branch back, `without` was there.
- `need` gives the item or the `NoItem` failure, so `remove` changed by three lines.
- The warning "do all checks before the first `State.set`" told me the safe order for `restore`.
- The comment on `Failure`, and the note about it, named the one trap.

## What the author did that hurt

- The `Failure` union must be kept by hand. Nothing checks it (see the probe).
- `below` walks the items and then drops all but the ids, so I had to pick the items out of the tree again.

## What in the API helped

- A new part of the state is a new `State` with a first value. An old record needed no thought and no code.
- The compiler asks for the handler and the reader once they are declared in the contract. This is from the types of
  `toLayer` (`Implementation`, `Readers`). I did not test it by leaving one out.
- A message sent again is answered from the record. I wrote nothing for that, and nothing for the lost replies.

## The four kinds of trouble, apart

- Missing feature of the API: none for this change.
- Awkward API: a new input is written in two places, its contract and its handler. The two states `items` and
  `gone` are written one after the other, and it is up to the author to write both.
- An author's mistake: none found.
- A wrong check: none found.
