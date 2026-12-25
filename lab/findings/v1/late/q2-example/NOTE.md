# q2-example

Prediction: the first version can open the record again, because a read of the new state default writes nothing to the store.
If the read does write the default back, the first version will fail to decode and the example shows the gap.

## What ran

Setup first: `pnpm install --frozen-lockfile --filter @kalfa/ledger...` at the repo root (the lab's setup links to
`kalfa/ledger/node_modules`, which a fresh clone lacks), then the four setup scripts in the brief.

Command, from `lab/`: `npx vitest run findings/v1/late/q2-example`

Saw: 1 test file, 1 test, passed. The prediction held.

Steps in `example.test.ts`, candidate 2 reservations:

1. The first version (`study/reservations/c2`) claims oak at 9 for Ada and closes.
2. The changed version (`study/reservations/maintainer/c2`) opens the same folder. It reads `waiting` and gets `[]`,
   the default of the new state `waits`. It reads `holder` and gets Ada. It sends nothing and closes.
3. The first version opens the folder again. It is not refused. `holder` reads Ada, and Ada's cancel answers the slot.

## What this cannot show

One run, one program (candidate 2 reservations), reads only: it says nothing about the rival, about notes, or about
a changed version that sends any input before the first version comes back.
