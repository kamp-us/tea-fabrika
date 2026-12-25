# Notes: a remove can be taken back, on the rival

This version was changed second, after candidate 2's version was finished and pushed.

## The first run, before any fix

- Commit `7187234` (`first attempt, rival`) holds it. It compiled the first time.
- The unchanged client works at every point of its script. All change checks and all start checks pass.
- The author's own 4 tests, copied with only their import paths changed, pass too.
- **Tries: 1.** Nothing was fixed after the first run. The counts by group are in `../REPORT.md`.

## My first wrong assumption

None that a run or a red check showed to be wrong. The nearest thing is a question I carried over from candidate 2: does a
new part of the saved state get its starting value on an old record by itself? There it did. Here it does not: `init` is
used for a new record only. `Machine.ts` fills a missing slice of a library, not a missing key of the author's model. I
found that by reading `Machine.ts` before I wrote the code, so it cost reading and not a try.

I then took the default out on purpose, to see what a person who did not look would meet. The program still compiles.
19 of the 56 tests in the change group fail, and 39 of the 41 runs of the client. The message names the key and the cure:
`Missing key at ["branches"]). A new field? Give it a default with Schema.withDecodingDefaultKey.` So this mistake is
silent for the compiler, and loud and well explained at the first open of an old record.

## Size

- `program.ts`: 59 lines added, 14 removed. One of each is an import path, because my folder is one level deeper.
- `open.ts`: 3 added, 3 removed. Two of each are import paths. `tree.ts`: not touched.
- So the change itself is 59 added, 14 removed. Five of the added lines name the shape of a stored item, or make a helper
  for a list of rising ids, both used more than once.
- Files touched for the change itself: 2.
- **I had to touch the `open`:** one line, the list of declared failures. I touched no library and no API.

## What I read outside the author's folder

- `rival/Machine.ts`, all 336 lines: to see what happens to a saved model that lacks a new key.
- A search in `rival/pages.ts` for a word on versions or defaults. It found nothing.
- The type file of `effect`'s `Schema`: for the exact name and form of `withDecodingDefaultKey`.
- I had already read the client, the checks and the kit for the first version.

## What the author did that helped

- `tree.ts` is plain data, nearly the same as in the other version. `place` and `below` did all the tree work.
- An item stores only its parent, and the list order is the order of children. A removed branch keeps its shape as a list.
- The notes name the three places a new failure must be added to. I followed that list and it was right.

## What the author did that hurt

- The set `DECLARED` in `open.ts` is a list of names as text. I took `NotTop` out of it to see: it still compiles, and 4
  checks go red, since the port then says `Refused`. The note is the only guard.
- The notes do not say what to do when the model gets a new key. That is the one thing this change needed to know.

## What the API did

- Helped: a handler gives back the next model, the answer and the events as one value. It is easy to see that a restore
  changes the tree and the list of branches together. A message id from before the change is still answered.
- Hurt: the model is one value with one schema, so a new key needs a default in the schema AND a value in `init`. The
  empty list is written twice, and only the one in `init` is asked for by the compiler.

## The four kinds of trouble

- A missing feature of the API: a place to say the starting value of one key once, for new and old records both. Also no
  helper that turns a declared failure into plain data.
- An awkward API: the default for old records is a function of the schema library that `Machine.ts` never mentions.
- An author's mistake: none found.
- A wrong check: none found.

## What this cannot tell

- As in the other version, the list of removed branches only grows until each is restored, and it is saved with the whole
  model at each step. I did not measure that.
