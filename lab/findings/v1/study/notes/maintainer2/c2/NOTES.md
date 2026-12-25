# Notes of the second maintainer: the change on candidate 2's version

The change works. The unchanged client passes across the swap at every move, the 16 change checks pass, the 12
starting checks pass. First run, no fix was needed. This was my second version: see the last part for what the
first one had taught me.

## Plain facts

- **My first wrong assumption.** That a read here could fail with a declared error, as an input can. A read is
  declared with `Rpc.make`, the same way as an input, and `Rpc.make` takes an `error`. But the `Readers` type in
  `candidate2/kalfa.ts` gives every read the error type `never`. So `words` cannot answer `failed NoNote` from
  inside the notebook. I saw this when I read `kalfa.ts`, before the first run, and wrote `words` to give `null`.
- **First run of the checks, before any fix:** 29 of 29 passed (1 client test over every swap point, 16 change
  checks, 12 starting checks). `tsc` was clean. Commit `first attempt, c2` holds that state.
- **Tries:** 1.
- **Lines** (from `change.diff`, tests left out, blank lines not counted): notebook.ts 52 added, 9 removed. open.ts
  7 added, 3 removed. In all 59 added, 12 removed. The diff also says `brief.ts` is only in the author's folder: see
  below.
- **Files touched:** 2, `notebook.ts` and `open.ts`.
- **Touched outside the notebook:** yes, `open.ts`. Two import paths (the folder is one deeper), the import of
  Brief, and 4 new lines that answer `words` and turn `null` into `failed NoNote`. Brief: not touched. Library, API:
  not touched.
- **Brief has no copy here.** `brief.ts` imports the API by a relative path, so a byte for byte copy one folder
  deeper cannot compile. My `open.ts` imports the author's own file, `../../c2/brief.ts`.

## What I read outside the author's folder, and why

- `test/kit.ts` (36 lines): to see what `read`, `run` and `exit` give, since the author's `open.ts` uses them.
- `candidate2/kalfa.ts` (96 lines): to see how a read is declared and run, and whether it can fail (no).
- Nothing else of the API. `Fold.ts`, `Fold2.ts`, `guards.ts`, `pages.ts` were not opened. I did not look for a
  migration helper, so one may exist.
- The spec, the port, the client and the checks were read for the first version already.

## How the swap is done

The saved key stays `notes`. Its schema is now a union: a record by id (each note with its words), or the old list.
One function, `byId`, reads both. The first save writes the whole thing back by id. Words of an old note are worked
out when asked, until that save. No step runs at open time, so a `search` or `words` on an old record writes nothing.

## The author: what helped, what hurt

- Helped: the notebook is 45 lines, one state, one input, one read, one output. Three places read the list.
- Helped: Brief and the host never see the notebook's layout. They use the public `notes` output only, which still
  gives a list. The `handed` files of the old version kept working with no change.
- Helped: the notes warned that the same id with other content is a defect. I kept every payload the same.
- Hurt, a little: `open.ts` names each question, and the `query` helper with its `as any` is the author's copy of
  something the kit lacks. A new question means an edit in the host.
- An author's mistake: none found that this change touched. The failure pattern in `open.ts` (`Empty|NotConnected`)
  would have needed an edit if `words` could fail by a declared error. It could not, so I did not touch it.

## The API: four kinds of trouble, kept apart

- **A missing feature of the API:** a read cannot fail with a declared error. The output gives `null` and `open.ts`
  makes `NoNote`. This is the one reason the change left the notebook.
- **A missing feature of the API (as far as I looked):** no step to move a saved state to a new shape. I used a
  union schema by hand.
- **An awkward API:** a read is declared like an input, with `Rpc.make`, which takes an `error`, but the error is
  not allowed. The declaration looks like it can do more than it can.
- **An awkward API:** the union's type must be told apart by hand (`Array.isArray` and two type claims with `as`).
- **A wrong check:** none found.
- Helped: a state has one name and one schema, so the swap is one schema and one `State.set` with the whole value.
  The old list is gone from the record after the first save. A new read is two short pieces: its declaration and its
  function.

## What the first version taught me (a bias of the order)

- The whole plan: read both layouts through one function, move on the first save, give `null` for a missing note
  and make the failure in `open.ts`. I had it before I opened this folder.
- That Brief cannot be copied, and why. On the first version this was my wrong assumption. Here I knew.
- The test file is the first one with one path changed.
- So the second version took less reading and less thought. That is the order, not the API.

## What this cannot tell

- One run, one maintainer, a small program.
- I did not test a record written by the new version and opened by the old one.
- I did not check how the union schema fails on a record that fits neither shape.
- The checks do not look inside the record, so they do not prove the layout is by id. The code does.
