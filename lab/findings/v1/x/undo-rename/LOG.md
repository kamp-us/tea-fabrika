# undo-rename: log

## Guess, written before any run (08:02 UTC)

1. A held Undo answers `changed` after a rename of the state alone because the Undo holds the state's name, and
   the library compares by name. The kernel's `renamedFrom` moves the saved value to the new name, but the record
   of the edit still says the old name. I expect the cause to be 1 to 3 lines in `../edits/lib/Scoped.ts`.
2. The smallest mend is to look the held name up through `renamedFrom` when the Undo is checked. I expect under
   15 lines, and the 96 Undo tests of `../edits/` to stay green on the copy.
3. The hard case: after a migration that changes the layout, I expect the mended Undo to write the old-shaped
   value back into the saved record, because the held value was saved before the migration. I expect the outputs
   to look fine for a while and the saved record to hold the old shape.

What would prove me wrong: the check compares values and not names (then the mend is elsewhere); the Undo already
refuses after a migration; or the kernel runs the migration on the held value too.
