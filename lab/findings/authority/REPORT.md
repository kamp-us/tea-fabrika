# After a restart, who decides that an input committed?

First rows. The study goes on; see "Latest".

## Latest

- **No model fails the undo twins (C7), with real reopens and a kill in every operation.** 15 variants, plus one broken control that does fail.
- **Nine models have one deciding record, shown from outside.** Put that record back an hour and the whole program is an hour back. Put anything else back and nothing changes.
- **Cluster, workflow and sql have two or more durable places that hold progress.** One SQL transaction writes them together, so a crash does not part them. A change to one table alone does, and no model notices.
- **Today's product has one table but two marks for "done".** The step's answer is saved, and then the engine's own receipt is saved. Between the two, a finished step runs again, and code that has since changed can end the process for good.

## The test

One process takes four inputs. The folder is copied after two (early) and after four (late). One durable part of the
late copy, alone, is put back to its early self. Then the program opens, and answers: what it shows, what it does with
the last two inputs when they come again, what undo does, what a new save does, what is on record.

- **decides**: looks as if the whole folder was put back. The commit is there.
- **same**: looks as if nothing was put back. That part is a copy.
- **parted**: neither. Two places hold progress, and now they disagree.

Code: `parts/parts.ts`. Expected verdicts, held by tests: `parts/*.test.ts`. What a person sees in each case: `results/parts/`.

## The table

| Model | What decides, and the line that reads it at start | Put back alone | Other durable places that hold progress |
|---|---|---|---|
| tx | key `<id>/log/<n>`, `contenders/tx/kernel/Process.ts:85-100` | decides | none |
| eventlog | `journal` row, `contenders/eventlog/kernel.ts:283-295` | decides | none |
| service | one log of lines, `contenders/service/kernel/Process.ts:101-125` | decides | none |
| atom | key `<program>/<id>/step/<seq>`, `contenders/atom/kernel.ts:110-125` | decides | none |
| ideal | `journal` row, `contenders/ideal/kalfa/Process.ts:108-137` | decides | none |
| reading | one file of lines, `findings/reading/kalfa/Process.ts:164-166` | decides | none |
| atlas | `journal` row, `findings/atlas/synthesis/kalfa/Process.ts` | decides | none |
| record (`07537a0`) | `kalfa_record` row, `state/Journal.ts:301-314` | decides, until there is a snapshot; then parted | `kalfa_snapshot`, trusted at open |
| component (`198cba3`) | `steps` row, `kalfa/Process.ts:217-235` | decides, until there is a snapshot; then parted | `snapshots`, trusted at open |
| ledger (`21b67f1`) | the cursor in the newest `steps/` entry, `kalfa/Store.ts:145-215` | `steps/`: same, made again from `inbox/` | `inbox/`: parted. `snapshots/`: parted |
| sql | `kalfa_inbox.state`, `contenders/sql/kernel.ts:324-336` | parted | the program's tables, `kalfa_outbox`, `undo_log`, each parted |
| cluster | upstream's `cluster_replies` row | parted | `cluster_messages`, `kalfa_state`, each parted |
| workflow | upstream's reply rows for the run and the activity | parted | `cluster_messages`, `kalfa_state`, each parted |
| today | the `journal/` stream, folded by tea | same (made again from `inbox/`) | `inbox/`: parted. A second mark for done, the `confirmed` entry |
