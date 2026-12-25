# Log of candidate 3

Each hypothesis was written before its step ran, and each "seen" entry after. The whole log covers 06:55 to 07:05 UTC.

## Plan and hypotheses

The clock gives 25 minutes, so the build is cut to what fits. Order: fold, duplicate names, typed client, a read that
may fail, the once guard. Mend 5 (a middleware's typed payload) and upstream's own `RpcClient` are expected NOT to fit.

- H1. The fold typed by key (`over: { notes }`) will compile with no cast in the page. It may fight Undo: Undo takes a
  list (`over([notes])`), so a page names its states two ways.
- H2. "New on a record with data" can be told with no kernel change: a fold with no mark for a state whose value is not
  its first value is late. It will be wrong for a state that was changed and put back to its first value (a guess).
- H3. A duplicate input name cannot be seen after `RpcGroup.merge`, so the program must take a LIST of groups. This
  changes every page (one line each).
- H4. A read that fails will fight the kernel's view, which has no failure channel. I expect to carry the failure as a
  value inside the answer and unwrap it in the client. A caller with no client then sees the wrapper.
- H5. The once guard needs one object per step. I guess `Step.CurrentStep` is that object. If it is not, the guard
  refuses a second message. A middleware that catches the guard's defect can still swallow it.
- H6. The once guard and Undo will not fight: Undo's handlers call no other handler.

## First run: candidate 2's own tests on candidate 3

Seen: 12 of 18 passed at first. All 6 failures were H4: a caller that reads with no client sees `{ _tag: "Ok", value }`.
The helper was repointed at the typed client, and the list of reads now has `get`. Then 18 of 18. H5 held: the step
object is one per step (the guards test passes with the once guard in).

## Hypothesis before the old attacks run

F1, F2 and F4 will be cured, since the third fold is the second fold. F5 (a step that changed nothing writes each
state's first value) will stand: nothing in the fold changed there. G2 (handler twice) will be cured, as a step that
dies with nothing kept. G3 and G3b (a swallowed failure) will stand. M1 is cured only for a LIST of groups: a page that
still calls `merge` itself is as silent as before. M2 (an answer type that changes) will stand.

## The old attacks, seen

23 of 23 pass once the titles say what was seen. CURED: F1, F2, G2. CURED IN PART: F4 (`fresh` is false while the
fold is behind; a fold that does not look at `away` still holds a wrong value). STAND: F5, G3, G3b, M2, and M1 for a
page that calls `merge` itself. The old helper had to unwrap `Ok` by hand: H4 again.

## My own attack: hypotheses

- A1. The once guard dies on the second run. A middleware that CATCHES that defect can turn it into a success. I
  expect one write kept and a made-up answer: the guard holds its letter and the swallow stands.
- A2. A page that merges the groups itself, and then gives one group, is not refused (the list is the only check).
- A3. An output the author names `read:find` next to a read `find` is not refused. I expect silence.
- A4. A search fold added to a record with notes: `find` answers right before the next step (the mend), where
  candidate 2 answered an empty list. The audit fold, added late, has a trail that misses the old steps: it is told
  `late` once, on its first step.
- A5. H2: a state changed and put back to its first value hides a late fold. I expect `late` false there.
- A6. The typed client refuses a wrong payload, an input that is not declared and an output that is not declared, at
  compile time.
- A7. A read that fails leaves no row, like a read that answers.

## My own attack, seen

- A1 BROKE as guessed: the caller sees success `7`, one write is kept. The guard stops a double write. It does not stop
  a swallow.
- A2 and A3 STAND as guessed: silence.
- A4 held: `find` is right before the next step, and the audit's first line says `late`.
- A5 NOT RUN: no page here can put a state back to its first value, and the clock did not allow a probe for it.
- A6 held: four compile errors, each caught by `@ts-expect-error`.
- A7 held: a failed read leaves no row.

## Mend 5 after all: hypothesis

The authors' rewrite (in `authors/`) kept 3 casts and the 1 hand-typed payload, all at a middleware. Upstream's
middleware type wants `Scope` where a step gives `CurrentProcess`, so the cast cannot go by typing alone. Guess: a
small `guard` on the program (about 20 lines) can take the code with its payload typed from the contract and hide the
one cast. Risk: the payload is a union over the inputs and may not narrow by the input's name.

## Mend 5, seen

It fit: `guard` is 20 lines in `kalfa.ts`. The risk was real: the payload over ALL inputs did not narrow (Room's
check is on two inputs of four, and `payload.who` did not compile). The cure is upstream's own `Rpc.Middleware<R>`:
the guard is told only the inputs its middleware was put on. Room and Inventory now have 0 casts and 0 payloads typed
by hand in the page. 65 tests pass in 7 files.

## A second round of my own attack: hypotheses

- A5. A state changed and put back to its first value, then a fold added. Guess: `fresh` says true and the first step
  is not told `late`. A fold that counts steps is then wrong with no sign.
- A8. A record made by candidate 2's Notes (the first fold) opened by candidate 3's Notes (the third fold). The fold's
  kept state has another shape. Guess: the open or the first read fails.
- A9. A3 again, served: with an output `read:find` and a read `find`, the read wins and the author's output is lost in
  silence.

## The second round, seen

- A5 BROKE as guessed: `fresh` is true at the open, the first step is not told `late`, and the count says 1 after 3
  steps. A mark of the value cannot tell "never changed" from "changed and put back".
- A8: my guess was WRONG. The record opens, every read answers right, and the trail keeps its two old lines. One false
  alarm: the first new line says `away`, though no step ran without the library. The first fold's marks were made
  another way, so the third fold reads them as a change.
- A9 as guessed: the read wins. The author's output `read:find` is never served, and nothing says so.
