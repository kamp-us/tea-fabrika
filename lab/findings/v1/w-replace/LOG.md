# Log: does candidate 2 still let a program be replaced?

Started 06:44 UTC. Hand-in limit 07:12 UTC. Hypotheses are written before each run. Results are added below them.

## Hypotheses (written 06:48, before any test of this folder ran)

1. **Same trace on candidate 2.** A second code for the same contract, opened on the SAME record, works only if it
   speaks of every saved state of the first: `notes` (renamed or migrated), `edits/log`, `audit/fold`, `search/fold`.
   Leaving one out is refused at open with the kernel's "kept before, and does not now" text. With `State.retire` for
   the folds and a migration for `notes`, the caller's answers stay the same. The held Undo button will NOT work if the
   second code retires Undo's log: it will answer `changed` or `blocked`. A lost reply sent again under the same message
   id gives the first answer, even after the swap. The caller's old line `@mine undo` (no `--edit`) does not fit
   candidate 2 at all, since `undo` needs the button's `edit`.
2. **A read from fabsh.** The product reader has no line that reads an output with a payload. `@mine find --word milk`
   will read as a typed input, not a read. So the smallest honest way is an input (it then costs a step on record).
3. **The contract moves.** (a) new optional field: opens, old replay still matches. (b) new field in an answer: opens,
   and a replay of an old message id DIES or fails at decode, since the saved reply lacks the field. (c) a failure
   added: opens, old caller gets a failure it has no type for. (d) library contract: same as (b) and (c) but by an
   import, with no line changed in the program. (e) input removed: opens when no message waits; an old caller's send
   is a defect, not a typed failure. (f) read added: fine. Read becomes input: old caller's `view("read:find")` is
   refused or dies. Guess: the kernel refuses NONE of these at open unless a message waits unread.
4. **The library moves.** A new REQUIRED field in an act of Undo's history is refused at open ("does not fit its
   schema"). An optional one opens. A fold whose value schema changes is refused at open the same way, though the value
   could be thrown away and built again from the states it is over.
5. **Two programs, one contract.** A contract is the `RpcGroup` plus two records of schemas. Two `Program.make` calls
   with different names can share it, and one caller function typed on the contract can hold either. Guess: the type
   of the process still carries the program's NAME, so the caller must be generic in the name.

## Results (06:50 UTC), against the hypotheses above

1. Held. Saying nothing is refused at open and the refusal names each thing. With a migration the notes are kept and
   old lines give their first answers. The held button answers `changed` when Undo is kept over the new state and
   `blocked` when it is retired: it never works after a change of layout. Not guessed: `State.retire("notes")` opens
   and the caller's notes are gone with no word. Not guessed: going back to the first code is refused.
2. Held. The reader takes `@mine find --word milk` as an input. Every other way to write a read is a fault.
3. Mostly held. The kernel refused none at open. Wrong guess for (e) and (f2): I expected a clear refusal, and the old
   caller gets a bare defect (`{}` or `TypeError: read is not a function`). New: (c2), a failure taken out of the
   contract makes the replay of a recorded failure a defect.
4. Held. Not guessed: a fold added to a record that already has notes says it is `fresh`, so `find` answers `[]` for a
   word that is there, until the next step. This is a wrong answer with no error.
5. The guess was wrong, for a poor reason: a caller typed for one program takes another, because the stand-in erases
   the program's type and `send("shred", {})` compiles too. A typed caller over the contract's own `RpcGroup` works.
   And the program's name is on the record: candidate 2 has no word for an old name.

Decisions made without asking: the caller is four fixed fabsh lines for Notes alone (read with the earlier
experiment's `read`), not the earlier seven with Watch and Brief, to fit the time. The results are pinned as inline
snapshots, written by the first run and then read line by line. Pad stands in for "a library's input" in 3(d), since
`UndoContract.ts` may not be changed from this folder.
