# Log: what does a year cost?

Started 07:00 UTC, hand-in limit 07:25 UTC. So this is one pass, not seven studies. Predictions were written at 07:06,
before any run.

## Predictions (before the run)

1. **Open.** The store has a snapshot (`candidates/joined/kalfa/Store.ts`, taken when the steps since the last one weigh
   more than it, at least 65,536 characters). So I predict open follows the size of the state now, not the steps ever
   taken: flat for a small state, linear for the one-list page (its state is the list).
2. **Answered ids.** They are the inbox entries (`in:<message id>`), kept for good. I predict lookup is flat (an index
   on the entry id) and bytes grow by about one input's size for each step.
3. **Events.** `Process.events` reads `store.said(0)`: always from the start. I predict linear in steps. Not run.
4. **Reads.** `find` over one list is linear in the notes. A keyed state is flat.
5. **Disk.** About 240 bytes of step plus the inbox entry for each step for a plain page, more with Undo, plus
   snapshots. For the one-list page the snapshots hold the whole list each time, so the disk grows faster than the steps.
6. **Load.** One message at a time, so in order. The last of 100 waits about 100 steps. A read does not take the lock,
   so it should not wait.
7. **Worst case.** My guess: the one-list page, where each snapshot is the whole list.

## What ran (07:01 to 07:12 UTC)

- `year.test.ts`, four ways at once, one core each. First try failed in two seconds: my retry check asked for a message
  id that was never sent, so it made a new note. Fixed by keeping each seeded id with its first answer.
- A doubt found on the way: in `year.test.ts` the state grows with the steps (every step adds a note), so "open is
  linear" there cannot say linear in what. Added `small-state.test.ts`: 100 notes, then up to 40,000 steps that add
  nothing. Prediction before the run: flat. It was flat.
- A second doubt, from reading `Store.ts` `accept`: an id seen before is looked for by reading the inbox from its
  start. Prediction before `retry.test.ts`: a retry of the newest id costs more than a retry of the first, growing with
  age. **Wrong.** Both are about 2.2 ms at 100 and at 40,000.
- The fold's open jumped from 26 ms at 1,000 to 584 ms at 4,000. Ran 2,000 and 3,000 to see the curve.
- Not run: events (3), a read through a fold's index (half of 4), 100,000 steps, any forgetting patch (2).

## After the first push (07:10 to 07:16 UTC)

- Undo with `keep: 50` on the keyed page reached 10,000: 56 ms a save, 4.3 s to open, 9.2 s for 100 at once. Not
  predicted. My worst-case guess (the one-list page) was wrong: this is worse at the same size.
- The control and the retry at 100,000 steps, each as its own record next to other runs. Open: 8 ms. Retry: 4.5 to
  5.1 ms, up from 2.2, with a new message up too. So flat is shown to 40,000 for the retry, not past it.
- The fold at 2,000 and 3,000: 39 ms and 262 ms. A jump, not a line.
- The second commit's message names these numbers, but its report edit failed. The third commit holds the report.
