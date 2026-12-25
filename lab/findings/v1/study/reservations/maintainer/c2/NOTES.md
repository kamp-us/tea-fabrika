# Maintainer's notes: the waiting list on candidate 2's version

## Facts

- First wrong assumption: coming from the rival, I expected the port adapter (`open.ts`) to need no change. It did:
  `open.ts` holds a list of the failure names it knows, and a name not in it comes out as `Refused`. The author's
  warning in `NOTES.md` said so, and I read it before my first run, so this never showed as a red check.
- An assumption I did not verify: that two `State.update` calls and two `emit` calls in one handler are saved as one
  step. The checks pass, also across `reopen`, but none of them kills the program in the middle of a step.
- First run of the checks, before any fix: 24 of 24 passed (1 client test over all 41 switch points, 10 change
  checks, 13 start checks). `tsc` was clean. That state is the commit `first attempt, c2`.
- Tries: one.
- Lines: 44 added, 6 removed (`change.diff`). Of these, 3 and 3 are import paths, and the name list in `open.ts`
  counts as 4 added and 1 removed because the formatter broke the longer line.
- Files touched: `program.ts` (the program) and `open.ts` (two names added to the list of known failures).
- Touched outside the program: the `open`, as said above. No library, no change to the API.

## What I read outside the author's folder, and why

- Nothing new. I did not open `lab/findings/v1/candidate2/` at all. The author's program showed every call I
  needed (`State.make`, `State.get`, `State.update`, `emit`, `Rpc.make`), and I copied their shapes.
- `port.ts`, `SPEC.md`, `client/run.ts` and the checks' entry points were read for the rival already.

## The author's code and notes

- Helped: the header of `program.ts` ("To add a rule, add a failure class, name it in the input's `error`, and fail
  with it in the handler before any write") and the warning "A new failure needs three places". Without the warning
  the first run would have shown `Refused` for `Free` and `Yours`.
- Hurt (author's choice, not the API as far as I read): the hard list of failure names in `open.ts`. The rival's
  author took any tagged failure. This is the one place where the change leaked out of the program.
- Small difference kept: this version gives `Free` and `Yours` with `data: {}`, as it gives `NotHeld`. The checks
  accept it.

## The API

- Helped: a new state with a `defaultValue` opened on the old saved record with no work. No optional key, no
  `?? []`.
- Helped: the contract is apart from the code, so `wait` and `waiting` are one line each at the top, with payloads
  typed from the schemas.
- Awkward: a handler is a list of effects (read, update, emit, update, emit). The order of the announcements is the
  order of the lines, which is clear, but a promotion is four statements where the rival has one returned value, and
  nothing in the handler says that they are saved together.
- Awkward (the author's note, met again): no said way to turn a thrown failure into tag and fields. That is why the
  adapter has its list.
- Missing feature: none met in this change.
- Author's mistake: none found.
- Wrong check: none found.

## What this cannot tell

- Whether a kill between the two updates of a promotion can leave a half step. Not tested.
- I did this version second. See `../REPORT.md` for what that order gave it.
