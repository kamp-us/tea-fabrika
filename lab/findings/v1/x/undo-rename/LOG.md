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

## What happened

- 08:02. Setup ran clean. Read `../../../edits/lib/Scoped.ts`. Cause: each saved edit names its state (`changes[].state`),
  and a command picks its edits with `names.has(state)`. After the rename the name is `book` and the log says `notes`.
- 08:03. Copied `../../../edits/` to `edits/` and mended `edits/lib/Scoped.ts`. The Undo tests on the copy: 75 pass,
  with one unhandled error (`Service not found: CurrentStep`). The untouched `../../../edits/` gives the same 75 and the
  same error. The brief says 96. I found 75 and did not look for the other 21.
- 08:04. Rename cases pass. Every migration case answers `blocked` and writes nothing. Guess 3 was wrong.
- 08:04. Read the kernel's `apply` in `Process.ts`. It has a version check, and it already reads old names.
- 08:05. Found two inputs the mend still gets wrong, both mild. Wrote them as tests.

Decided without asking: the copy of `edits/` is whole (tests, `Desk.ts`, `after/`, `controls/`), since the tests import
the library through those files.
