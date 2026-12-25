# rival-migrate: log

## Guess, written before any run (08:02 UTC)

- Passing `migrations` and `renamedFrom` through the rival's `Machine.make` takes under 15 lines, because the
  rival keeps its model in one kernel state and the kernel already has both options on a state.
- With it, the Notes storage change on the rival is one migration of the whole model, and the hand-kept old layout
  in `study/notes/maintainer/rival/` goes away. I expect the rival's change to be within 10 lines of candidate 2's.
- One model with one migration will read about the same as candidate 2's state with its own migration for the
  first change. For a second migration on top, I expect the rival to read worse: each step must rebuild the whole
  model, while candidate 2 touches one state.
- Wrong if: the pass-through needs more than 30 lines, or the kernel refuses a migration on the rival's state (for
  example because the rival's saved value is not a plain schema), or a second migration is just as short on the
  rival.

## What happened

- 08:02. Setup done. Patched a copy of `Machine.ts`: `migrations` to the state, `renamedFrom` to the program.
- 08:03. First run: the rival's change, both second migrations and the control all green on the first try. The one
  red group was a record from the hand-kept layout: refused at open. Marked `it.fails`.
- 08:03. Attack tests. One guess wrong: a migration that returns an extra old key opens, and the key is dropped.
- 08:04. Added `m.migration`, 5 lines, so `old` is typed from the old fields as it is on candidate 2.
- Decided without asking: the second change is "one list again, each note with its words", because it keeps every
  reply the same and brings back a key name with a new shape. `renamedFrom` is the program's, since the rival's
  one state has a fixed name.
