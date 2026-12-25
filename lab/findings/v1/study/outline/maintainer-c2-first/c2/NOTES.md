# Notes: a remove can be taken back, on candidate 2

This version was changed first, before anything of the rival was read.

## The first run, before any fix

- Commit `70a4a14` (`first attempt, c2`) holds it. It compiled the first time.
- The unchanged client works at every point of its script. All change checks and all start checks pass.
- The author's own 5 tests, copied with only their import paths changed, pass too.
- **Tries: 1.** Nothing was fixed after the first run. The counts by group are in `../REPORT.md`.

## My first wrong assumption

None that a run or a red check showed to be wrong. The nearest thing is a doubt I had before I wrote the code: that a new
`State` on an old saved record might need a step of its own, such as a version number. The API's `recover: "refuse"` made
me think of it. It does not need one. The default value is what an old record gives. The doubt cost nothing, because I
tried the plain way first.

## Size

- `outline.ts`: 60 lines added, 5 removed. Two of each are import paths, because my folder is one level deeper. So
  the change itself is 58 added, 3 removed.
- `open.ts`: 2 added, 2 removed, all import paths. `tree.ts`: not touched.
- Files touched for the change itself: 1. I touched no `open`, library or API for the change.

## What I read outside the author's folder

- `candidate2/kalfa.ts`: to see how a read is declared, and whether a `State` can be added.
- `candidate2/guards.ts`: opened in the same command. It was no help and not needed.
- `test/kit.ts`: to see what the author's `open` stands on.
- The client's `run.ts` and the list of the tester's checks, as the brief allows. I read the names and the key lines of
  the change checks before I wrote the code, so "1 try" is a try by someone who had seen what is asked.

## What the author did that helped

- `tree.ts` is plain data with small functions. `place` puts an item at a position, and restore uses it as it is.
- An item stores only its parent, and the order of one list is the order of the children. So a removed branch keeps
  its shape as a plain slice of that list, and putting it back is adding the slice.
- The header of `outline.ts` says how to add an input and a question. It was right.
- The notes say that every check must come before the first write, and that the `Failure` union must be added to by hand.

## What the author did that hurt

- Little. The `Failure` union for `open.ts` is a list by hand. I took `NotTop` out of
  it to see: it still compiles, and 5 checks go red with a thrown `SchemaError`. The note about it is the only guard.

## What the API did

- Helped: a new `State` with a `defaultValue` opens on an old record with no more code. A message id from before the
  change is still answered with its first reply. A new input, read and event are each one entry on the contract page,
  and the handler's payload type comes from there. The two states change together in one step.
- Hurt: nothing stopped me. An event named `removed`, a read named `removed` and a state named `removed` live side by
  side, which works but had to be tried.

## The four kinds of trouble

- A missing feature of the API: one, small. No way to turn any declared failure into plain data, so the union by hand.
- An awkward API: none met in this change.
- An author's mistake: none found.
- A wrong check: none found.

## What this cannot tell

- The list of removed branches only grows, until each is restored. The whole list is one state, so each remove writes all
  of it again. I did not measure what that costs on a long record.
