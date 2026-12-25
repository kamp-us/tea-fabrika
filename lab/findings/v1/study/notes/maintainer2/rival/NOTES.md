# Notes of the second maintainer: the change on the rival's version

The change works. The unchanged client passes across the swap at every move, the 16 change checks pass, the 12
starting checks pass. First run, no fix was needed.

## Plain facts

- **My first wrong assumption.** That a full copy of the author's folder, one folder deeper, would run with Brief's
  file byte for byte the same. It does not: `brief.ts` imports the API by a relative path
  (`../../../rival/Machine.ts`), and from `maintainer2/rival/` that path points at nothing. A copy that is byte for
  byte the same cannot compile here. So there is no copy of Brief: my `open.ts` imports the author's own file,
  `../../rival/brief.ts`. Brief is untouched because it is the same file. I saw this before the first run.
- **First run of the checks, before any fix:** 29 of 29 passed (1 client test over every swap point, 16 change
  checks, 12 starting checks). Commit `first attempt, rival` holds that state.
- **Tries:** 1.
- **Lines** (from `change.diff`, tests left out, blank lines not counted): notebook.ts 50 added, 8 removed. open.ts 8 added, 4 removed. In all
  58 added, 12 removed. The diff also says `brief.ts` is only in the author's folder, for the reason above.
- **Files touched:** 2, `notebook.ts` and `open.ts`.
- **Touched outside the notebook:** yes, `open.ts`. Three import paths (the folder is one deeper), the import of
  Brief, and 4 new lines that answer `words` and turn `null` into `failed NoNote`. Brief: not touched. Library, API:
  not touched.

## What I read outside the author's folder, and why

- `SPEC.md`, `port.ts`: the behavior and the shape of a reply.
- `rival/Machine.ts`, the first 250 lines: to see how the model is saved (one `State` under one schema, so an old
  record must fit the new schema), whether an output can fail (no), and whether a handler may give part of a model
  (yes).
- `tester/controls.test.ts`, `client/client.test.ts`, the head and tail of `client/run.ts`, the end of
  `tester/checks.ts`: how to call `playAcross`, `changeChecks`, `startChecks`.
- `tester/goodChanged.ts` (5 lines): opened by habit, told me nothing.

## How the swap is done

The old record has `notes`, a list. The new model has `notes` (optional, the old list) and `byId` (optional, a record
by id, each note with its words). Every read goes through one function, `kept`, that joins both. The first save on
an old record moves the list into `byId` and empties `notes`. Words of an old note are worked out when asked, until
that save. No step runs at open time, so a `search` or `words` on an old record still writes nothing.

## The author: what helped, what hurt

- Helped: the notebook is 36 lines with one handler and two outputs. All reads of the list were in three places.
- Helped: the notes say that `open.ts` is the only joint between the two programs, and that message ids with other
  content throw. I did not have to find either out.
- Helped: Brief keeps its own copy of the notes and its own record, so the notebook's layout does not reach it.
  The lost reply of `m2` needed no work: the kernel's record gives the first reply.
- Hurt, a little: `open.ts` lists the questions by name, so a new question means an edit there.
- Not a mistake of the author, but a limit: `hear:<count>` and the event order by count still rest on notes only
  being added. I kept that.

## The API: four kinds of trouble, kept apart

- **A missing feature of the API:** an output cannot fail. `words` must answer `failed NoNote`, and a pure read has
  no failure. So the output gives `null` and `open.ts` makes the failure. This is the one reason the change left the
  notebook.
- **A missing feature of the API:** no step to move an old saved model to a new shape. I did it by hand with two
  optional keys that live side by side. It works, but the old key `notes` stays in the schema for good.
- **An awkward API:** a handler gives the keys that change and cannot drop a key, so the old list is set to `[]`
  and not removed.
- **An author's mistake:** none found.
- **A wrong check:** none found.
- Helped: the model is plain data under a schema, and outputs are pure functions of it. Reading old and new shapes
  through one function was easy and needed no new input, so nothing new is written or announced.

## What this cannot tell

- One run, one maintainer, a small program. A first-run pass may be luck.
- I did not test a record written by the new version and opened by the old one.
- The checks do not look inside the record, so they do not prove the layout is by id. The code does.
