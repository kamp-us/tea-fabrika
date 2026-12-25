# q1-example: a lost Brief reply, sent again after an edit

Prediction: the c2 notes program answers the second send of the same Brief from what it kept, so the count of
notes stays the same even though a note was edited in between. If it does not, the test will show a second note.

## What ran

From the repo root, once: `pnpm install --frozen-lockfile` (without it the run stops at
`Cannot find package 'fast-sha256'` from `kalfa/ledger/src/EntryId.ts`; the brief's setup alone is not enough).
From `lab/`: `npm install`, the four setup scripts of the brief, then

```sh
npx vitest run findings/v1/late/q1-example
```

Result: 1 file passed, 2 tests passed (candidate 2 and the rival), about 1 second.

## What the test does

[`resend.test.ts`](./resend.test.ts), through the public port only:

1. `save` one note that holds `src/a.ts`, `connect`, then `changed` for `src/a.ts` under id `m3`. Reply: notes `[1]`.
2. The reply counts as lost. A second note that also holds the path is saved, and the program is killed and
   opened again (`reopen`).
3. `m3` is sent again. The reply equals the first one (`[1]`, not `[1, 2]`). The `notes` answer is the same before
   and after (2 notes). The announcements are the same, with one `matched`.
4. A new id `m5` with the same path answers `[1, 2]`. So the old reply was kept, not worked out again.

The prediction held, on both builds.

## The gap

The spec (`study/notes/SPEC.md`) has no input that edits a note. A note can only be saved. So "a note was edited"
is played here as one more save. The wanted behavior as worded cannot be run on the lab's code as it is.

## What this cannot show

It cannot show what happens when the text of an existing note changes, when the resend races the first send, or
when the kept reply is lost with the folder: it is one path, one order, two builds, made-up data.
