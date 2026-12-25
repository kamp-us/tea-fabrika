# q1-control

Prediction: a plain map keyed by the reply's id, with no special mechanism, sends a lost Brief reply again after
a note was edited, and the count of notes stays the same. I expect the test to pass.

## What ran

Command, from `lab/`: `npx vitest run findings/v1/late/q1-control`

Saw: 1 test file passed, 1 test passed, 210 ms. The prediction held.

The test is `control.test.ts`. It is a plain notebook and Brief on one JSON file behind the study's port
(`study/port.ts`), with no kernel and no machine. Each reply is kept in a plain map by message id and written to
the file. The steps: save two notes, connect, send `changed` as `m4` (reply names note 1), edit note 2 so it also
holds the path, send `m4` again, reopen, send `m4` again. Both repeats give the first reply. The count of notes is
2 before and after. A new id `m6` names notes 1 and 2, so the repeat was the kept reply and not a fresh answer.

Two things to know when you compare this with the example:

- The study's spec (`study/notes/SPEC.md`) has no `edit` input. The control adds one of its own.
- `study/notes/rival/open.ts` names its `hear` message by the count of notes, on the ground that notes are only
  added. An edit keeps the count and changes the content, so that id would be sent again with other content. I
  read this in the code and did not run it.

This cannot show how the lab's two implementations behave on an edit, or that the plain map holds up under two
senders at once or a kill in the middle of a write: the control runs one sender and writes the file whole.
