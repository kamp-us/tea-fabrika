# Reference solutions

My own answers to `rename-state`, graded with the same hidden tests, to tell "the subjects failed" from "the model
makes this hard". Each file replaces the one of the same name in the model's `programs/`.

| File               | What it is                                                              | Hidden tests                                           |
| ------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------ |
| `service/notes.ts` | the plain rename, with `formerly: ["notes"]` and nothing else           | all pass                                               |
| `ideal/Notes.ts`   | the plain rename, with `renamedFrom: ["notes"]` and nothing else        | all pass                                               |
| `tx/Notes.ts`      | the plain rename, with `from: [Cell.source(old, ...)]` and nothing else | fails: undo of the first new step loses every old note |
| `sql/notes.ts`     | rename the table, drop undo's old triggers, fix the names in undo's log | all pass                                               |

The `sql` rename without the trigger and log lines fails too: undo raises `StepFailed`.
