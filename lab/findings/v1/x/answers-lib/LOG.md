# Log of `answers-lib`

## Guess, written before anything ran

The form: `Answers.keep(Program, handlers)` in the program wraps each handler and keeps its reply in a state family under
the message id. `Answers.door(process)` in the host sends as the kernel does, then reads the state for that id. What the
state holds wins over the kernel's saved reply. Without an entry the kernel's word stands.

1. It needs no kernel line beyond the message id of `join2`. The library is under 80 lines.
2. Of the ten rows of `reply-ways` it is right on the shape rows with a migration, as `version` is, also on "another
   meaning". Without a migration the open is refused, so it blocks a rollback as `refuse` does.
3. A declared failure cannot be kept, since nothing of a failed step is. The changed failure row stays as bad as the
   kernel's `outdated`. A kernel change would be needed.
4. A copy taken over while a caller waits: the old copy cannot read the state and says `TakenOver`. No false answer.
5. A migration over 10,000 kept answers may not fit in one entry, so the open is refused. This is my main worry.
6. An undone step keeps its answer only if the family is marked as not reversible.
7. Clearing works with a ring of ids beside the family, at a flat cost. After it the kernel's false words are back.
8. Reopen with 10,000 kept: under 200 ms, against about 10 ms for the kernel's saved replies.
9. Verdict I expect: beside the kernel's saved reply, not instead of it.

What would prove me wrong: a false answer through the door that the kernel alone does not give, or a step whose cost
grows with what is kept.
