# Maintainer notes: the change on the rival's version

I did this version second, after candidate 2's. Read the counts with that in mind.

## The answer

- The unchanged client works across the change: `playAcross(before, after, n)` gives no differing move for
  `n` = 0, 1, 3, 5, 8, 13, 21, 28.
- Change checks: 16 of 16 pass. Starting checks on the new version: 12 of 12 pass.
- Brief is untouched. I did not copy it: my `open.ts` imports the author's file, `../../rival/brief.ts`, for the
  reason given in the notes of the first version (a copy one folder deeper cannot find the API).
- Tries: 1. `npx tsc --noEmit -p findings/v1` is clean.

## My first wrong assumption

No run proved an assumption wrong here, so this is the nearest true thing. Before I read `Machine.ts` I assumed
the model might be rebuilt by playing the old inputs again through `run`, so that a changed `save` would rewrite
the past. It is not: the model is one saved value, and `run` only sees the value as it is now. I learned that by
reading, before I wrote a line. One more assumption I hold and did not test: that a saved model without a declared
key is refused. I made both keys optional because of it. It may not be needed.

## The first run of the checks, before any fix

It is the commit `first attempt, rival`. All 36 tests passed (8 client runs, 16 change checks, 12 starting checks)
and the compiler was clean. There was no fix after it.

## What I changed

- `notebook.ts`: the model has a new optional key `byId` (a record from id to `{ text, words }`). The old key
  `notes` (one list) is now optional, is still read, and is never written. While `byId` is missing, the notes are
  built from the old list. The first `save` of the new version writes the whole of `byId`. A new output `words`
  gives the words or `null`.
- `open.ts`: four import paths (my folder is one level deeper, and Brief is the author's file), and the `words`
  question, which turns `null` into `failed` with `NoNote`.
- Lines: 56 added, 12 removed (from `change.diff`). Files touched: 2 (`notebook.ts`, `open.ts`).
- Outside the notebook I touched the `open` (the host), for the new question and the paths. No library, no API,
  not Brief.

## What I read outside the author's folder, and why

- `lab/findings/v1/rival/Machine.ts`, lines 80 to 106 and 125 to 336: how the model is saved and loaded, whether a
  step replaces the model or merges into it (it merges), and what an output may give.
- Nothing else new. The spec, the port, the client runner and the checks I had read for the first version.

I did not open the kernel or the test kit.

## The author's code and notes

- Helped: the notebook is 36 lines and pure. `run` is a plain function from the model to the next model, so the
  swap was two small helpers (`load`, `list`) and no change of shape in the handlers.
- Helped: `open.ts` reads any output by name through one `out` helper, with no cast per question. The new
  question was 4 lines there.
- Helped: Brief hears the notes through the public `notes` output under the id `hear:<count>`. The count of notes
  is the same in both layouts, so the id and its content are the same across the swap.
- Hurt, a little: failures are found by a text search for a tag in a thrown error. I did not need it, since my
  failure is made in the host.
- No author's mistake found.

## The API

- Helped: the whole model is one schema I can see, and optional keys are plain schema. A step merges what it
  returns into the saved model, so writing `byId` alone left the rest in place.
- Helped: replies and announcements are the kernel's. The lost reply of `m2`, the two `saved` and "nothing twice"
  passed with no code from me. An output is a pure function, so it cannot leave a trace.
- Missing feature: an output cannot fail with a declared error. I answer `null` and the host makes `NoNote` of it.
- Missing feature: no way to move a saved model to a new shape, and, since a step merges, no way to drop a key.
  The old list stays in the saved record forever, stale after the first save.
- Awkward: an output's argument is typed by hand (`{ id: number }`), and `machine.read` gives `unknown`.
- Wrong check: none found.

## What this cannot tell

- Whether the stale `notes` list in the record ever hurts. Nothing reads it once `byId` is there.
- A crash in the middle of the first save of the new version was not tested.
- One try here is not a fair count against two on the first version: see `../REPORT.md`.
