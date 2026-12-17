# How to open or close a change request

`ChangeRequests` holds three calls: `openOrFind`, `open` and `close`. They write through `CodeHost.OpenWriter` and
`CodeHost.CloseWriter`.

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

## After an unclear write

After `WriteMayHaveApplied`, read the change request back before you write again. A `Closed` state alone does not tell
you whether the host posted the note, and each `close` with a note may post another comment.
