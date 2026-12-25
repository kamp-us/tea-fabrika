# q1-counter

Prediction: a resend of the Brief reply after a note edit keeps the count when the resend carries the same key.
It breaks when the edit changes what the key is made from (the note's words), so the resend adds a second note.

## What ran

Command, from `lab/` (after `pnpm install --frozen-lockfile` at the repo root, since `npm install` in `lab/` alone
left `fast-sha256` missing and even the rival's own test could not load):

```sh
npx vitest run findings/v1/late/q1-counter
```

Result: 1 test, 1 failed, as a counter should. The count of notes stayed 1. The resend did not come back.

## The counter

The smallest input: save one note, `connect`, `changed` (id `m1`), edit note 1, send `m1` again.

- The rival host names Brief's `hear` message by the count of notes (`study/notes/rival/open.ts`), on the ground
  that notes are only added. An edit keeps the count and changes the content.
- So after one edit the resend of `m1` throws: `the message in:hear:1 to p was sent before with another content`.
- A new message (`m2`) throws the same way. Brief hears nothing more until another note is saved.

My prediction was half right: the key did break, but it is the `hear` key, and the result is a refusal, not a
second note.

## What I did not find

- The lab has no edit input. Neither `study/notes/{c2,rival}` nor `study/notes/maintainer/*` has one. The edit here
  lives in a copy of the rival notebook inside `counter.test.ts`, and the host rule is copied by hand.
- Candidate 2 was read, not run. Its host keeps the handed notes in a file by message id, so a resend carries the
  first notes again. By reading, it should survive the same input.

This cannot show how either version behaves with an edit its own author wrote, since no author was asked for one.
