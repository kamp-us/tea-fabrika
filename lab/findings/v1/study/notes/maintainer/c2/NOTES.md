# Maintainer notes: the change on candidate 2's version

## The answer

- The unchanged client works across the change: `playAcross(before, after, n)` gives no differing move for
  `n` = 0, 1, 3, 5, 8, 13, 21, 30.
- Change checks: 16 of 16 pass. Starting checks on the new version: 12 of 12 pass.
- Brief is untouched. I did not even copy it: see "Brief's file" below.
- Tries: 2. `npx tsc --noEmit -p findings/v1` is clean.

## My first wrong assumption

I assumed a read (a question) can fail with a declared error, the way an input can. I wrote
`Rpc.make("words", { ..., error: NoNote })` and `yield* new NoNote()` in the reader. On this API a reader's error
type is `never`: `Readers` in `lab/findings/v1/candidate2/kalfa.ts` takes only the success. The compiler said so.

## The first run of the checks, before any fix

It is the commit `first attempt, c2`. No test ran: the suite failed to load with
`Cannot find module '../../../candidate2/kalfa.ts' imported from .../maintainer/c2/brief.ts`. The compiler gave that
error too, and one more: `Effect<readonly string[], NoNote, CurrentProcess>` is not assignable to
`Effect<readonly string[], never, CurrentProcess>` for `reads.words`.

## What I changed

- `notebook.ts`: a new state `byId` (a record from id to `{ text, words }`, or `null` when never written). The old
  state `notes` (one list) is still declared and read, never written. While `byId` is `null`, the notes are built
  from the old list on each read. The first `save` of the new version writes the whole of `byId`. A new read `words`
  gives the words or `null`.
- `open.ts`: three import paths (my folder is one level deeper), and the `words` question, which turns `null` into
  `failed` with `NoNote`.
- Lines: 49 added, 11 removed (from `change.diff`). Files touched: 2 (`notebook.ts`, `open.ts`).
- Outside the notebook I touched the `open` (the host), for the new question and the paths. No library, no API,
  not Brief.

## Brief's file

A copy of `brief.ts` in my folder, byte for byte the author's, cannot load: it imports
`../../../candidate2/kalfa.ts`, and my folder is one level deeper than the author's. I may write nowhere else, so I
cannot put the API where that path points. My decision: my `open.ts` imports the author's own file,
`../../c2/brief.ts`. So Brief is the author's bytes because it is the author's file. `change.diff` shows it as
"Only in c2". This is trouble from the task's folder rule, not from the API or the author.

## What I read outside the author's folder, and why

- `SPEC.md`, `port.ts`: the behavior and the port.
- `client/run.ts`, `tester/checks.ts` (the top and the `words` lines), `tester/controls.test.ts`,
  `client/client.test.ts`: to learn how to call the three things my test must run.
- `lab/findings/v1/candidate2/kalfa.ts`: a search for a way to move a saved state to a new layout (none found),
  and the lines on `reads`, after the compiler refused a failing read.

I did not open the kernel or the test kit.

## The author's code and notes

- Helped: the notebook is 45 lines with one state, so the storage swap stayed inside one file. The note "A new
  failure must be added to that pattern in `open.ts`" told me where failures get their tags. The warning that the
  same id with other content is a defect told me not to change what the host hands to Brief.
- Helped: Brief gets the notes through the public `notes` question, so Brief never sees the storage layout.
- Hurt, a little: every question is wired by hand in `open.ts`, with a copied `query` helper and a cast. A new
  question in the notebook is not reachable until the host is edited too.
- No author's mistake found.

## The API

- Helped: replies to message ids and the announcements live in the kernel's record, not in my state. The lost
  reply of `m2`, the two `saved` and "nothing twice" passed with no code from me. A read leaves no trace by
  construction, so building the notes from the old list inside a read is safe.
- Helped: a second state with a default sat beside the old one with no ceremony. Old folders opened as they were.
- Missing feature: a read cannot fail with a declared error. I answer `null` and the host makes `NoNote` of it.
- Missing feature: no way to say "this state replaces that one" (a migration). I keep the old state declared
  forever and fall back to it by hand. The old list is never removed from the saved record.
- Awkward: none beyond the two above.
- Wrong check: none found.

## What this cannot tell

- The words are computed at save time for new notes and on each read for old notes, until the first save. I did
  not measure the cost.
- A crash in the middle of the first save of the new version was not tested. I rely on the step being one unit.
- I assumed, and did not check in the kernel, that a state whose schema allows `null` saves and loads `null`.
  The checks pass with it.
