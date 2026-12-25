# Notes of the author: Notes with a brief, on the rival

Time was short (about ten minutes on the clock), so the program is small and the tests are one file.

## The first attempt, as it was

- Commit `first attempt` holds it unchanged.
- It compiled the first time. `tsc` was only run after the fix, and was clean then.
- First wrong result in a test: `Error: the message in:f to p was sent before with another content`.
  The first attempt put the notebook's notes inside the payload of Brief's `connect` and `changed`. A message
  sent again after a new note had a larger payload, and the kernel refuses that.
- My own test also sent `save` again under an old id with a new text. The kernel refuses that too. I changed
  the test to send the same text. So: the same id with OTHER content throws, it does not give the first reply.
- Tries: 2. The second passed.

## Decisions

- Two programs, `notebook.ts` and `brief.ts`, each made with `make`, each with its own ledger folder
  (`<dir>/notebook`, `<dir>/brief`). Brief imports nothing of the notebook.
- The rival API has no way for one program to listen to another. So `open.ts` carries the notes: before each
  `connect` and `changed` it reads the notebook's public `notes` output and sends it to Brief's own input `hear`,
  under the id `hear:<count of notes>`. `hear` is not a port input.
- Announcements live in two records, so their shared order is not saved anywhere. Brief keeps a `log` of its
  matches with how many notes it knew then, and `events` in `open.ts` puts each `matched` after that many `saved`.
  This is right because Brief hears every note before it answers a `changed`.
- A failure is found by looking for its tag in the thrown error's text (`failed` in `open.ts`). Crude.
- `search`, `notes` and `about` are outputs: pure reads of the model, so they write nothing.

## Counts

- Program lines: notebook.ts 37, brief.ts 71, open.ts 81 (after formatting; see `wc -l`). Test: one file.
- Casts (`as`): 2 `as const` in the programs, 4 in `open.ts` (payloads and outputs come back untyped).
- Payload types written by hand: 2 output arguments (`{ word: string }`, `{ path: string }`), and the two
  result shapes cast in `open.ts`.
- Kernel opened: once, `candidates/joined/test/support.ts`, to see what `one` returns (`kill`, `tell`) and how
  `said` reads events. `Store.ts` was seen only in the stack of the error above.
- Not read: `pages.ts`, `Undo.ts`, `Others.ts` (no time). No forbidden folder was read.

## Wanted and not found

- A way for a program to hear another program's events or outputs.
- One ordered list of announcements across programs.
- Typed output reads: `machine.read` gives `unknown`.
- A plain way to tell a declared failure from a crash at the caller.

## Warnings for the next person

- A `saved` announcement and Brief's knowledge are joined only in `open.ts`. A new input that reaches Brief
  must go through the same `hear` step first.
- If notes can ever be edited or deleted, the id `hear:<count>` and the event order by count both break.
- Not tested: the same id for inputs of different kinds, unknown-shaped payloads, a kill in the middle of
  `changed` between `hear` and the answer (it should be safe: both are sent again on a retry).
