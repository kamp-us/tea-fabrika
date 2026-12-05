# How to read issues page by page, and catch up later

An issue read gives one page at a time, oldest update first, and says where the next page starts. A whole read and a
later catch-up are the same loop: read from where the last page said until it says nothing more.

## Read one issue

```ts
import { CodeHost, Issue, Read, RepositoryPath } from "@kalfa/codehost";
import { Effect, Schema } from "effect";

const repository = Schema.decodeSync(RepositoryPath.RepositoryPath)("acme/board");
const id = new Issue.IssueId({ repository, number: Issue.IssueNumber.make(3) });

const one = CodeHost.CodeHost.use((host) => host.get(Read.Read.issue(id))); // Option<Issue.Issue>
```

None means the host has no issue of that number in that repository: no issue at all, a change request's number, or an
issue moved to another repository.

## Read every issue, then catch up

Keep the `Since` the last page gave you. Start from `Since.from(time)` the first time, and from the kept one later.

```ts
import { DateTime, Option } from "effect";

// Reads every open issue updated from `start` on. Answers what it saw and where to start next time.
const catchUp = (start: Issue.Since) =>
  Effect.gen(function* () {
    const host = yield* CodeHost.CodeHost;
    const seen = new Map<number, Issue.Issue>();
    let since = start;

    while (true) {
      const filter = new Issue.Filter({ states: ["Open"], updatedSince: since });
      const page = yield* host.get(Read.Read.issues(repository, filter));
      for (const each of page.issues) seen.set(each.id.number, each); // a later one replaces an earlier
      if (Option.isNone(page.next)) {
        const last = page.issues.at(-1);
        // Next time, start at the newest update seen, or where this page started.
        const next = last === undefined ? since : Issue.Since.from(last.updatedAt);
        return { seen, next };
      }
      since = page.next.value;
    }
  });

const first = catchUp(Issue.Since.from(DateTime.makeUnsafe("2026-01-01T00:00:00Z")));
```

- A page holds at most `codehost.list.most` issues. An issue read never fails `TooMany`: a long read is cut into pages.
- `page.next` is none at the end of the read.
- An issue edited while the loop runs moves to a later update time, so the loop may see it twice. Keep the last of each
  number, as the map does.
- To catch up later, call `catchUp` again with the `next` you kept. It gives the issues of that last second again, so
  key what you store by issue number. Save `next` with `Schema.encodeSync(Issue.Since)` if it must outlive the process.

## Why `Since` holds numbers

A host lists the issues of one second in no promised order. `Since` holds a time and the numbers of the issues of that
very second a page already gave, so the next page neither repeats nor skips one. A count to skip could skip an issue
the host never gave.

## Filter the read

`Issue.Filter` takes:

- `states`: `["Open"]`, `["Closed"]` or both.
- `labels`: every label must be on the issue, by exact text. `"bug"` and `"Bug"` are two labels.
- `milestone`: a milestone's number.
- `updatedSince`: where the read starts.

Each key you leave out lets everything through. An issue holds no body and no author: read them some other way if you
need them.
