# q2-counter

Prediction: the first version can open the record again when the new version only read the default of a new state.
But I expect a break when the new version reads the default and then writes any other field, since the write may save the new state too.

## What ran

Command, from `lab/`: `npx vitest run findings/v1/late/q2-counter`. The test file is `counter.test.ts`.
One extra setup step was needed first: `pnpm install --frozen-lockfile --filter @kalfa/ledger...` at the repo root,
because `kalfa/ledger` could not find `fast-sha256`.

The test fails on purpose: 1 test, 1 failed. It shows the gap. Each try uses the changed reservations program
(`study/reservations/maintainer/c2`) on a new folder, closes it, then opens the folder with the first version
(`study/reservations/c2`).

| Try                                                          | The first version |
| ------------------------------------------------------------ | ----------------- |
| A: read `waiting` only                                       | opens             |
| A2: one `claim` only                                         | opens             |
| B: `claim`, then `cancel` with nobody waiting                | refused           |
| C: `wait` on a free slot (fails with `Free` before the read) | opens             |
| D: read `waiting`, kill, open again, read                    | opens             |
| E: `claim`, `wait`, `cancel`: the line is empty again        | refused           |

The refusal is the same in B and E: `NotOpened: p was not opened: no state is named "waits", and one is saved.`

## The counter

The smallest input found is try B, two moves: `claim` then `cancel` by the same person. No `wait` was ever sent,
and the waiting list never held a value other than its default. The cancel reads the default of `waits` inside an
input that also writes `holds`, and after that step `waits` is saved. So the wanted behavior holds for a read
through a question (A, D), and breaks for a read inside an input that writes something else. The prediction held.

Try E is a second counter of another kind: the new state was used and went back to a value equal to its default,
and the first version is still refused. The refusal is by name in both tries, never a wrong answer.

Not checked: whether a read of the default inside an input that writes nothing saves the state. The changed
program has no such input (try C fails before it reads `waits`).

This cannot show why the read gets saved (I did not read the kernel), nor whether the same holds for the rival or
for the notes program.
