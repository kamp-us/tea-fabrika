# Notes: the outline on candidate 2

## The first attempt, as it was

Commit `26b4a7d` (`first attempt`) holds it untouched.

- **Did it compile the first time?** No. One error in my files, in `open.ts`, none in the program:
  `findings/v1/study/outline/c2/open.ts(31,16): error TS2488: Type '[string, unknown] | undefined' must have a '[Symbol.iterator]()' method that returns an iterator.`
  It was my own destructuring of `Object.entries(event)[0]`, not the API. `outline.ts` and `tree.ts` compiled the
  first time.
- **The first wrong result in a test:** none. The four tests I wrote first passed on their first run, before the
  compile fix (vitest does not type check).
- **Tries:** 2 compiles (one fix), 2 test runs (the second after adding a fifth test, which also passed).
- `npx tsc --noEmit -p findings/v1` still prints 2 errors, both in `findings/v1/x/ids/Things.ts`. They were there
  before my files and are outside my folder, so I left them. With my files it prints nothing else.

## Counts

- Program: `outline.ts` 176 lines (contract about 75, code about 100), `tree.ts` 68 lines, `open.ts` 38 lines.
  Tests: 133 lines, 5 tests.
- Casts (`as`): 4 in `open.ts` (`input`, `payload`, the read's name and its argument, each `as never`, because
  the port hands over strings and `unknown`). 0 in `outline.ts` and `tree.ts`. 2 in the tests, on a read's reply.
- Payload types written by hand: 0. Every handler and reader got its payload type from the contract. The helper
  `put` has four hand-typed parameters, which are not a payload.
- Kernel opened: twice, both under `lab/candidates/joined/`. `test/support.ts`, to see what the kit's `open`
  gives back (`p`, `run`, `kill`, and that `said` reads announcements from the file). `lib/Sequence.ts`, to see
  that its numbers start at 1 and how to take one. I did not open `kalfa/` itself.
- I read nothing I was told not to read.

## Decisions

- The tree is one list in one `State`. An item stores its parent only. The order of the list gives the order of
  children, so `at` is counted and never stored. Positions can have no gap by construction.
- Ids and positions are `Schema.Number` in payloads, not `Schema.Int`. A payload that does not fit its schema is
  a crash, not a declared failure, and the spec wants `NoPlace` for `at: 0.5`.
- `Empty` is reported as `{ tag: "Empty" }` with no `data`, since it has no fields. Other failures carry `data`.
- A read with a wrong argument shape (say no `id`) throws. The spec says no question fails, for the arguments it
  lists.
- A `send` that ends in something other than a declared failure (a crash, a stopped program) throws.
- `events` reads the saved record with the kit's `said`, so it needs no state of its own.
- `reopen` kills the copy and opens the same folder with the kit's `open`.

## What I wanted and did not find

- A way to turn a declared failure into plain data. I made a `Failure` union of all five classes and encode with
  it in `open.ts`. A new failure class must be added to that union by hand, and nothing checks it.
- A plain way to send by name and get "ok or declared failure" back. I used `Effect.match` on `p.send` and four
  casts.
- A read with no payload: `Rpc.make("outline", { success })` works, but the caller must still pass `{}`.
- The stand-in's `toLayer` wants an `outputs` key even when the program has none (`outputs: {}`).

## Warnings for the next person

- A handler must do all its checks before its first `State.set` or `emit`. I did not test whether a failed step
  rolls its writes back, so the code does not lean on it.
- `ids.next` is taken only after the checks, so a failed `add` uses up no id.
- `open.ts` imports the test kit, which imports vitest. The application can only be opened under vitest.
- A repeated message id is answered by the kernel, not by my code. My test shows it holds for an `ok` and for a
  declared failure, also after `reopen`.
- The crossing-moves rule holds because the program takes one input at a time. Nothing in my code locks.

## What this cannot tell

One author, one small program, about 25 minutes. The hidden checks may read the spec differently on `Empty`'s
`data`, on wrong argument shapes, and on ids that are not whole numbers.

## The end

- Branch: `claude/study-outline-c2`.
- Commit: the one after `26b4a7d` on that branch (its hash is in the final report; a commit cannot name itself).
- My own tests: 5 of 5 pass (`npx vitest run findings/v1/study/outline/c2/` from `lab/`).
- The two hardest things: (1) turning a failure and an announcement into the port's plain `{ tag, data }`, which
  the API has no helper for; (2) choosing payload schemas loose enough that a bad number gets the declared
  failure and not a schema crash.
