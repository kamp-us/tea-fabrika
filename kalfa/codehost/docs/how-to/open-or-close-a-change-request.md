# How to open or close a change request

`ChangeRequests` holds four calls: `openOrFind`, `open`, `close` and `noteClose`. They write through
`CodeHost.OpenWriter`, `CodeHost.CloseWriter` and `CodeHost.CloseNoteWriter`.

## Open one, or find the one already open

```ts
import { ChangeRequest, ChangeRequests, Comment } from "@kalfa/codehost";
import * as Ref from "@kalfa/git/Ref";
import { Effect, Schema } from "effect";

const ask = new ChangeRequests.OpenAsk({
  source: { repository, name: Schema.decodeSync(Ref.BranchName)("fix-typo") },
  target: Schema.decodeSync(Ref.BranchName)("main"),
  title: "Fix a typo",
  description: "",
  draft: true,
});

const opened = ChangeRequests.openOrFind(repository, ask); // Draft | Open
```

`openOrFind` first reads the Draft and Open change requests from the exact source repository and branch, and answers
the lowest-numbered one. Only when there is none does it open one. If the open fails `AlreadyOpen`, because someone
opened one in between, it reads once more and answers that one. It needs `CodeHost` and `OpenWriter`.

`ChangeRequests.open(repository, ask)` skips the read and opens at once. It fails `AlreadyOpen` when a live change
request has the same source and target, and `NoSuchBranch` when either branch does not exist.

## Close one, with a note

```ts
const closeWithNote = (id: ChangeRequest.ChangeRequestId) =>
  Effect.gen(function* () {
    const note = yield* Schema.decodeUnknownEffect(Comment.Text)(
      "Closing: the typo was fixed elsewhere.",
    );
    return yield* ChangeRequests.close(id, note); // Closed
  });
```

- The note is optional. With a note, `close` posts it even when the change request is already closed.
- A merged change request fails `ChangeRequestEnded`. An absent one fails `NoSuchChangeRequest`.

## Close one, then note it as its own write

```ts
const closeThenNote = (id: ChangeRequest.ChangeRequestId, note: Comment.Text) =>
  Effect.gen(function* () {
    const closed = yield* ChangeRequests.close(id); // Closed, no note
    const posted = yield* ChangeRequests.noteClose(id, note); // Posted
    return { closed, posted };
  });
```

- `noteClose` posts the note and does nothing else: it never closes or reads the change request. It needs
  `CloseNoteWriter`, which on GitHub runs under the `close` action.
- An absent change request fails `NoSuchChangeRequest`. A lost reply is `WriteMayHaveApplied` for the note alone, so a
  caller that records each write knows the close's outcome apart from the note's.

## After an unclear write

After `WriteMayHaveApplied`, read the change request back before you write again. A `Closed` state alone does not tell
you whether the host posted the note, and each `close` with a note may post another comment.
