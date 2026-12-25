# Attack on candidate 2: report

**The answer.** Candidate 2's contract parts held: Undo over a family, the declared refusal's record, a read that
cannot write. Its fold library did not. `Fold.ts` breaks in four ways, and one of them takes back the claim it was
built for: a fold can stop the whole process, with no bug in the author's fold function. The cause is one design slip
with a small cure: the fold mixes typed values (`State.get`) with saved-form patches, and marks them by raw
`JSON.stringify`. A mended copy, `FoldFixed.ts` (about 20 changed lines), cures three breaks and makes the fourth
visible. The middleware door is as strong as upstream makes it, which is not very: a check can run the handler twice
or turn a declared failure into a success, and the record keeps it.

How sure: high for each row below, since each is a test that runs. 33 tests pass in three files. A break is asserted
as seen, so a later mend of the candidate turns that test red.

Run from `lab/`: `npx vitest run findings/v1/w-attack/`. Types: `npx tsc --noEmit -p findings/v1` is clean.

## The attacks

| #    | Attack                                                    | Result                      | Test                     | Smallest counterexample, or why it held                                                                                                                                                                                                   |
| ---- | --------------------------------------------------------- | --------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F9b  | Fold over a `BigIntFromString` state                      | **Broke, worst**            | `attack2.test.ts` F9b    | One state, one fold that counts steps, one no-op input. The first step is `Stopped`. `mark` calls `JSON.stringify` on a bigint, outside the `try`. The same page with no fold works.                                                      |
| F9   | Fold over a `ReadonlySet` state                           | **Broke**                   | `attack2.test.ts` F9     | A no-op passes, the first `add` is `Stopped`. The undo patch is made for the saved list and is put on the `Set`.                                                                                                                          |
| F9 r | Recovery after that stop                                  | **Broke**                   | `mend.test.ts` recovery  | Kill, reopen with the same code: it opens, reads work, the next step stops it again. Only taking the fold out helps.                                                                                                                      |
| F4   | A fold that throws once, then is mended                   | **Broke**                   | `attack.test.ts` F4      | add 0, add 1, throw on add 10, add 100. Sum 101, the list sums to 111. `fresh` is true while `behind` is true. After the good step `behind` is false, `away` is false. Wrong for good, across a reopen.                                   |
| F1   | `away` after a removed key                                | **Broke**                   | `attack.test.ts` F1      | put a, put b, drop a. The undo puts `a` back at the end of the object, the text differs, `away` is true with the library never out.                                                                                                       |
| F2   | A state whose saved form is not its type                  | **Broke**                   | `attack.test.ts` F2      | `NumberFromString`, tick 3, tick 5. `before.when` is `"3"`, `after.when` is `5`, `away` is true on every such step.                                                                                                                       |
| F5   | A read that becomes a write                               | **Broke, small**            | `attack.test.ts` F5      | One no-op step keeps 6 changes: each fold's own state, and the first value of every state a fold is over. A page with no fold keeps only what its handler wrote.                                                                          |
| F3   | A state first written in this step                        | Held                        | `attack.test.ts` F3, F3b | My guess was wrong. The kernel records a first value on first read, so the undo patch always has a value under it.                                                                                                                        |
| F3c  | A handler that only reads                                 | Held                        | `attack.test.ts` F3c     | The fold is told `changed: []`.                                                                                                                                                                                                           |
| F6   | Two folds over one state                                  | Held                        | `attack.test.ts` F6      | Both are told the same, step for step.                                                                                                                                                                                                    |
| F7   | A fold over a state another fold wrote                    | Not expressible             | none                     | `Fold.make` gives out no state, so `over` cannot name it. If it could: watchers see the handler's changes only, so the second fold would see the first one's value one step late.                                                         |
| G2   | A middleware runs the handler twice                       | **Broke**                   | `attack.test.ts` G2      | `Effect.andThen(effect, effect)`: one message, one step, two notes.                                                                                                                                                                       |
| G3   | A middleware swallows a declared failure                  | **Broke**                   | `attack.test.ts` G3      | `Effect.catch(effect, () => Effect.succeed(-1))`: an odd number answers `-1`. The same message replays `-1` after a kill, with the check gone.                                                                                            |
| G3b  | The swallowed failure becomes a value of the wrong type   | Held                        | `attack.test.ts` G3b     | `Unanswerable`, nothing kept, the process goes on. The success schema is checked.                                                                                                                                                         |
| G1   | A middleware writes a state, then refuses                 | Held                        | `attack.test.ts` G1      | The write is dropped with the step.                                                                                                                                                                                                       |
| G4   | A denied message after a kill, with the lock off by then  | Held                        | `attack.test.ts` G4      | Still `Denied`. A new message id is saved.                                                                                                                                                                                                |
| M1   | Two libraries both give `undo`                            | **Broke, quiet**            | `attack.test.ts` M1      | `a.merge(b)` keeps `b`'s `undo`, `b.merge(a)` keeps `a`'s. No type error, no run time error. The payload a caller must send depends on the order of two words.                                                                            |
| M2   | A contract whose answer type changes, with a record saved | **Broke, loud but untyped** | `attack.test.ts` M2      | Save with a number answer, reopen with a page that says text. The open is not refused. A new message works. The old message replays as a defect (`SchemaError: Expected string`), not a declared failure, so a caller cannot match on it. |
| U1   | Family keys with `/`, `%`, `_`, empty                     | Held                        | `attack.test.ts` U1      | Four pairs, each: transfer, kill, undo, kill, redo.                                                                                                                                                                                       |
| U2   | Redo after a reopen                                       | Held                        | `attack.test.ts` U0      |                                                                                                                                                                                                                                           |
| U3   | One step over a plain state and a family member           | Held                        | `attack.test.ts` U3      | Both go back and both come again.                                                                                                                                                                                                         |
| R1   | A read that writes behind a cast                          | Held                        | `attack2.test.ts` R1     | The read fails for want of the step service. No row. The process goes on.                                                                                                                                                                 |
| Mend | The same attacks on `FoldFixed.ts`                        | F1, F2, F9, F9b cured       | `mend.test.ts`           | F4: `fresh` is false while behind and the next good step is told `away`. The value is still wrong unless the fold rebuilds on `away`.                                                                                                     |

## What I would change, and what it costs

1. **Give a fold saved-form values on both sides, or typed values on both sides, never a mix.** `FoldFixed.ts` takes
   saved form. Why: it is the cause of F2, F9 and F9b. Cost: the fold's author reads saved values (a string for a
   `NumberFromString`), and the library needs the kernel's `toSaved`, which is internal today. Typed on both sides is
   nicer to read and costs a decode of `before`. Sure: high.
2. **Mark by a text that does not depend on key order.** Why: F1. Cost: 10 lines. Sure: high.
3. **Keep the old marks when the fold throws.** Why: F4. Then `fresh` is false while behind, and the next good step is
   told `away`, which is the truth: a step ran that this fold did not see. Cost: one line, and every fold must treat
   `away` as "rebuild", which the search fold already does and the audit fold cannot. Sure: high that it shows the
   fault, medium that `away` is the right word for it. A third state, `missed`, may read better.
4. **Wrap the whole watcher body, not only the fold call.** Why: any throw in the library's own code stops the process
   today. Cost: 3 lines. `FoldFixed.ts` does not do this, since with mends 1 and 2 I found no throw left. Sure: medium.
5. **Say in the contract that a middleware is trusted code.** G2 and G3 are upstream's shape: a middleware is given
   the handler as an effect and may do anything with it. A cure inside Kalfa (run the handler at most once, compare the
   exit) would be owned code against the owner's hypothesis. Cost of doing nothing: a library's check can change an
   answer and the record cannot tell. Sure: high on the facts, low on the right cure.
6. **Check a saved answer against the contract when the process opens, or give a replay that no longer fits a
   declared failure.** Why: M2. Cost: unknown, it is kernel work. Sure: medium.
7. **Refuse a merge that names one input twice, when the program is made.** Why: M1. Cost: 5 lines in
   `Program.make`. Sure: high.

## What this cannot tell us

- **Reads.** I did not test a read during a half-written step, two copies of one process, or a read on a stopped
  process beyond seeing that outputs fail with `Stopped` (F9). The claim that a read sees only whole steps rests on my
  reading of `Process.ts`, not on a test.
- **A kill in the middle of a step under a middleware.** G4 kills between steps only.
- **A handler left out by a spread that hides a type error**: not tried. M2 changes an answer type only, not a
  payload, a failure or a removed input.
- **Two families under one Undo, and a family member retired or renamed**: not tried.
- **A renamed state under a fold**, and a fold whose library is retired and comes back with marks in the old key
  order: not tried. With `FoldFixed.ts` the marks of an old record are in another form, so the first step after an
  upgrade would be told `away` once. That is a guess, not a test.
- **Scale.** Every fold reads and marks every state it is over on every step, by `JSON.stringify` of the whole value.
  I did not measure what that costs for a large state.
- **`FoldFixed.ts` is a sketch.** It passes the 5 mend tests and nothing else. It was not run against the candidate's
  own 11 tests.
- The tests show what this kernel does today. F3 held only because the kernel records a first value on first read. A
  kernel that stops doing that brings F3 back.
- I did not clone upstream Effect. The installed 4.2.2 source was enough for what I checked.
