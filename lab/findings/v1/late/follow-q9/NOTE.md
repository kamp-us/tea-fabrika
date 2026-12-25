# Follow-up to question 9: does the held Undo fail safe after a rename

Guess, written before any run: yes, the held Undo changes no saved state and sends no announcement after the rename.

## The test

`safe.test.ts` saves two notes, archives the first, holds the Undo button, restarts on the renamed layer
(`renamed.ts`, copied from `../q9-counter/rename.test.ts`), then reads `active`, `nextUndo`, `trail` and `behind`
before and after the held Undo and expects them equal.

Command, from `lab/`: `npx vitest run findings/v1/late/follow-q9/`

What I saw: not run. The task came at 07:50 UTC with a hard stop at 07:54, which left no time for the setup
(`pnpm install`, `npm install`, four setup scripts). So the guess above is still only a guess, and whether "fails
safe" holds is not answered. The test file is a draft that has never been compiled or run; it may not even load.

## What it cannot show

Even when run, it compares only the four outputs the layer exposes, and `trail` and `behind` are fixed values in the
renamed layer. It does not read the saved files on disk or the list of announcements sent, so a write that no output
shows would pass unseen. It also cannot say why the rename gives `changed`.
