# How to read issue comments, and catch up later

A comment read is the issue read's loop over comments: one page at a time, oldest update first, until a page says it
is the end. Read every comment on a repository's issues, or only one issue's.

## Read every comment since a time

```ts
import { CodeHost, Comment, Read, RepositoryPath } from "@kalfa/codehost";
import { DateTime, Effect, Option, Schema } from "effect";

const repository = Schema.decodeSync(RepositoryPath.RepositoryPath)("acme/board");

// Reads every issue comment updated from `start` on. Answers what it saw and where to start next time.
const catchUp = (start: Comment.Since) =>
  Effect.gen(function* () {
    const host = yield* CodeHost.CodeHost;
    const seen = new Map<number, Comment.Comment>();
    let since = start;

    while (true) {
      const page = yield* host.get(
        Read.Read.issueComments(repository, new Comment.Filter({ updatedSince: since })),
      );
      for (const each of page.comments) seen.set(each.id, each); // an edited one comes again: keep the last of each id
      if (Option.isNone(page.next)) {
        const last = page.comments.at(-1);
        const next = last === undefined ? since : Comment.Since.from(last.updatedAt);
        return { seen, next };
      }
      since = page.next.value;
    }
  });

const first = catchUp(Comment.Since.from(DateTime.makeUnsafe("2026-01-01T00:00:00Z")));
```

- A page holds at most `codehost.list.most` comments, and the read never fails `TooMany`.
- A comment edited during the read moves to a later update time, so the loop may see it twice. Keep the last of each
  id.
- To catch up later, start from the `next` you kept. It gives the comments of that last second again, so key what you
  store by comment id.

## Read one issue's comments

Name the issue's number in the filter. The repository is the read's own.

```ts
import { Issue } from "@kalfa/codehost";

const onIssue = new Comment.Filter({
  issue: Issue.IssueNumber.make(3),
  updatedSince: Comment.Since.from(DateTime.makeUnsafe("2026-01-01T00:00:00Z")),
});
const page = CodeHost.CodeHost.use((host) =>
  host.get(Read.Read.issueComments(repository, onIssue)),
);
```

An issue the host does not have gives an empty page, not a failure.

## What a comment holds

Each `Comment.Comment` holds its `id`, what it is on (always an `OnIssue` here), its `link`, its `author` (a host
account, or the ghost when the host no longer has it), its `text`, and `createdAt` and `updatedAt`.

The read gives only comments on issues. Some hosts, GitHub among them, list pull request comments with issue comments;
those never come back here.
