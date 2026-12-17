# How to post a comment

Post through `CodeHost.CommentWriter`. Say whether the target is a change request or an issue: some hosts number the two
in one list and some in two, so a number alone does not say which.

```ts
import { ChangeRequest, CodeHost, Comment, Issue, Read, Write } from "@kalfa/codehost";
import { Effect, Schema } from "effect";

const onIssue = new Comment.OnIssue({
  id: new Issue.IssueId({ repository, number: Issue.IssueNumber.make(3) }),
});
const onChange = new Comment.OnChangeRequest({
  id: new ChangeRequest.ChangeRequestId({ repository, number: ChangeRequest.ChangeNumber.make(7) }),
});

const post = (target: Comment.Target, asked: string) =>
  Effect.gen(function* () {
    const writer = yield* CodeHost.CommentWriter;
    const text = yield* Schema.decodeUnknownEffect(Comment.Text)(asked); // fails on blank text
    return yield* writer.write(Write.Write.comment(target, text)); // Comment.Posted { id, link }
  });
```

- The text is Markdown, kept byte for byte and never trimmed. It must hold a character that is not white space. The
  package sets no length limit; a host refuses text that is too long with `HostRefused`.
- The answer is a `Comment.Posted`: the new comment's `id` and its `link`, an `https://` address. To see the whole
  comment, with its author and times, read it back with `Read.issueComments`.

## Handle a refused comment

| Failure                         | Means                                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `HostRefused`, reason `kind`    | The target is there, as the other kind: an issue's number asked as a change request, or the other way. |
| `HostRefused`, reason `missing` | The target is not there.                                                                               |
| `HostRefused`, reason `moved`   | The host answered about another number (on GitHub, an issue transferred away).                         |
| `HostUnreadable`                | The host's answer about the target could not be read. Nothing was posted.                              |
| `WriteMayHaveApplied`           | The comment may be up.                                                                                 |

## Do not retry blindly

A comment has no key the host could tell a retry by, so a second post of the same text is a second comment. The
package never retries. After `WriteMayHaveApplied`, record the unclear result and do not post again on your own. On an
issue, a comment read from just before the write can show whether it landed:

```ts
import { DateTime } from "effect";

// Read the issue's comments from a moment before the post, and look for the text.
const landed = (issue: Issue.IssueNumber, text: Comment.Text, before: DateTime.Utc) =>
  Effect.gen(function* () {
    const host = yield* CodeHost.CodeHost;
    const filter = new Comment.Filter({ issue, updatedSince: Comment.Since.from(before) });
    const page = yield* host.get(Read.Read.issueComments(repository, filter));
    return page.comments.some((each) => each.text === text);
  });
```

Read every page if the first one has `next`. A comment on a change request cannot be read back this way.
