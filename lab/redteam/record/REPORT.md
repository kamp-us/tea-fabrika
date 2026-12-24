# Second opinion on "record"

*Work in progress.*

## Latest

Checked at the builder's commit `a33787f`. Each line is a test in `breaks/` that passes while the failure is there. Run
`cd lab && npx vitest run redteam/record`.

1. **"Closed: old code drops what it does not know" is open by a side door, and T7 is weaker than claimed.**
   - Drop a field as the README says (`version: 1`), then undo once: **the process never opens again** (`V1`).
   - A union of the old and new shape, old one first: the start check passes and the next write drops the field (`V5`).
   - `version: 1` for a new meaning (euros to cents): old code stops, and new code reads 5 euros as 5 cents, in silence (`V4`).
2. **A renamed event on a running wire is delivered again from the start** (`V9`, and a renamed input, `V9b`).
3. **The snapshot still decides.** After a rename, the history read beside a snapshot keeps the old name. One undo then
   takes back half of an input and says `undone` (`V2`). From the records alone it is right.
4. **A copy that is behind refuses an input from old state** (`S4`): a typed failure returns before the store is asked.
5. **Two members of a family with one key**, after the key's fields are declared in another order: the saved one reads empty (`V6`).
6. **An idle Watch writes 2 records at each poll** (3.3 GB a year at 10 seconds), and a timer pushes a person's change out of undo's
   1,000 remembered steps in under three hours (`C5`, `C6`).
7. **"A step never waits" lets through** Effect's own SQLite client, `forkDetach` and `PubSub.publish`. And each *repeat* of a message
   runs the handler again, with no second copy about (`S1` to `S3`).

Most of these have a small fix. I will say which do not.
