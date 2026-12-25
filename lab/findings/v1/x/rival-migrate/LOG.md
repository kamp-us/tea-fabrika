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
