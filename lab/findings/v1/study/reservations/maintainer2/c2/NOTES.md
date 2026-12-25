# Notes: the waiting list on the candidate 2 version (second maintainer)

## First wrong assumption

I assumed a record written by the old program would not open with a program that declares one more state, and that I
would need a version or a migration step. It was wrong: a new `State.make("lines", ...)` with a `defaultValue` opens
the old record as it is and starts empty. I found this out by running, not by reading. Nothing in the author's notes
or in the program said it either way.

## First run of the checks, before any fix

- Committed as `first attempt, c2`.
- 33 of 33 passed: the client across the change at 10 values of `n` (0, 1, 5, 10, 15, 20, 25, 30, 35, 40), the 10
  change checks, the 13 start checks.
- `npx tsc --noEmit -p findings/v1` was clean on that state.
- Tries: 1. The only change after the first attempt was the formatter rewrapping one line in `open.ts`.

## Counts

- Lines: 40 added, 6 removed in `change.diff`. Of the 6 removed, 4 are import paths (my folder is one level deeper) and
  the formatter's rewrap, 1 is the name list in `open.ts`, 1 is the `events` line, and the rest is the `cancel` write.
- Files touched: 2, `program.ts` and `open.ts`.
- Outside the program: one line in `open.ts`, the list of failure names (`Free`, `Yours` added). The author's notes
  warned about exactly this. No library and no API change.

## What I read outside the author's folder, and why

- `../../port.ts` and `../../SPEC.md`: the brief says to.
- `../../client/run.ts`, `../../client/client.test.ts`: the signature of `playAcross`.
- `../../tester/checks.ts`: only a `grep` for check names and `failed(` lines, and the two exported functions at the
  end. I wanted to know if `wait` on a closed hour had a rule. It has none, so I added none.
- `../../tester/controls.test.ts`: how the checks are called.
- I did not open `lab/findings/v1/candidate2/` or the test kit. The author's program was enough of an example.

## The author's code and notes

Helped:

- The header comment of `program.ts` says how to add a rule (class, `error` union, fail before any write). True.
- "A new failure needs three places" in the notes. Without it I would have seen `Refused` on the first run.
- One state as a plain array, and the `same(room, hour)` helper, which I reused for the line.

Hurt: nothing. The notes say the tests are thin. I leaned on the tester's checks, not on the author's test.

## The API

Helped:

- Inputs, reads and events are declared in one place with schemas, so a new input, read and event were three lines,
  and the handler payloads were typed with no work.
- A second state with a default needed no word about the old record.
- The reply of each message id is kept by the kernel. I wrote no code for "same id, first reply", also across the
  change of program.
- A step is all or nothing as far as the checks can see: two `State.update` and two `emit` in one `cancel` gave
  `freed` then `promoted` in order.

Awkward API (not missing, not a mistake):

- The failure name list lives in the `open`, outside the contract. The contract already knows the names.

Missing feature: none that I met. Author's mistake: none that I met. Wrong check: none.

## Decisions

- The line is one array for all slots, oldest first. The position is the place among the entries of that slot.
- `wait` on a closed hour gives `Free` (nobody can hold it). The brief names no other failure.
- The promoted person leaves the line of that slot. Their places in other lines stay.
- Not tested by me beyond the tester's checks: a kill in the middle of a `cancel` with a promotion.
