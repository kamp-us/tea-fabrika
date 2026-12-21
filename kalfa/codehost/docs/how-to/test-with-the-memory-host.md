# How to test your code against the memory host

`@kalfa/codehost/memory` is a whole code host held as a plain value. Use it as the fake in your own tests: seed a host
with what the test needs, provide its layer where your program asks for `CodeHost` or a writer, and read the host
back afterwards.

## Seed a host

A host is built with pure functions that each answer a `Result`: a new host, or `BadHost` when the step makes no sense.

```ts
import {
  Author,
  ChangeRequest,
  HostAccount,
  Issue,
  RepositoryPath,
  Settings,
} from "@kalfa/codehost";
import * as MemoryHost from "@kalfa/codehost/memory";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { DateTime, Option, Result, Schema } from "effect";

const repository = Schema.decodeSync(RepositoryPath.RepositoryPath)("acme/board");
const ada = new HostAccount.HostAccount({ id: HostAccount.AccountId.make(7), name: "ada" });
const at = DateTime.makeUnsafe("2026-01-01T00:00:00Z");

const pull = new ChangeRequest.Open({
  id: new ChangeRequest.ChangeRequestId({ repository, number: ChangeRequest.ChangeNumber.make(1) }),
  source: new ChangeRequest.SourceBranch({
    repository: Option.some(repository),
    name: Schema.decodeSync(Ref.BranchName)("fix-typo"),
  }),
  target: Schema.decodeSync(Ref.BranchName)("main"),
  newest: Schema.decodeSync(CommitId)("a".repeat(40)),
  title: "Fix a typo",
  description: "",
  author: new Author.Account({ account: ada }),
});

const issue = new Issue.Open({
  id: new Issue.IssueId({ repository, number: Issue.IssueNumber.make(2) }),
  title: "A typo on the front page",
  labels: [],
  milestone: Option.none(),
  assignees: [],
  createdAt: at,
  updatedAt: at,
});

const seeded = Result.getOrThrow(
  Result.flatMap(MemoryHost.add(MemoryHost.empty, pull), (host) => MemoryHost.file(host, issue)),
);
const settings: Settings.Values = { most: Settings.Most.make(500) };
```

The steps for each part of a host:

| To seed                      | Use                                                   |
| ---------------------------- | ----------------------------------------------------- |
| A change request             | `add`, then `change` to edit it as a person would     |
| Reviews                      | `addReview`, `dismissReview`                          |
| An issue                     | `file`, then `changeIssue` to edit it                 |
| A comment by someone else    | `addComment`, then `changeComment` to edit it         |
| What a change request closes | `closes`                                              |
| Commits and branches         | `hold` (parents first), then `point` to move a branch |
| A check on a commit          | `setCheck`                                            |
| Host settings                | `setHostSettings`                                     |
| Access grants                | `install`, `grantAs`                                  |

[The memory host reference](../reference/memory.md) gives each one's rule.

## Run your program on it, then read the host back

`MemoryHost.layer(host, settings)` gives `CodeHost`, every writer, and `MemoryHost`, the service the controls run on.
`MemoryHost.get` reads the host as it is now.

```ts
import { describe, expect, it } from "@effect/vitest";
import { CodeHost, Comment, Read, Write } from "@kalfa/codehost";
import { Effect } from "effect";

// The code under test: comments on every open issue.
const remindAll = Effect.gen(function* () {
  const host = yield* CodeHost.CodeHost;
  const writer = yield* CodeHost.CommentWriter;
  const page = yield* host.get(
    Read.Read.issues(repository, new Issue.Filter({ states: ["Open"] })),
  );
  for (const each of page.issues) {
    const text = Schema.decodeSync(Comment.Text)("Still open: any news?");
    yield* writer.write(Write.Write.comment(new Comment.OnIssue({ id: each.id }), text));
  }
});

describe("remindAll", () => {
  it.effect("comments once on each open issue", () =>
    Effect.gen(function* () {
      yield* remindAll;
      const after = yield* MemoryHost.get;
      expect(after.comments.map((each) => each.on.id.number)).toEqual([2]);
    }).pipe(Effect.provide(MemoryHost.layer(seeded, settings))),
  );
});
```

Each build of the layer starts from the host you gave it, so tests do not share state.

## Change the host in the middle of a test

`MemoryHost.update(step)` takes one step on the live host, the way a person or another program would act between two
of your calls. A step that fails changes nothing.

```ts
const closed = new Issue.Closed({ ...issue, _tag: "Closed", closedAs: "Completed", closedAt: at });
yield * MemoryHost.update((host) => MemoryHost.changeIssue(host, closed));
yield * MemoryHost.markMerged(pull.id, Schema.decodeSync(CommitId)("b".repeat(40)));
```

## Make a read or a write fail

```ts
import { Errors } from "@kalfa/codehost";

const down = new Errors.HostUnavailable({});
yield * MemoryHost.update((host) => Result.succeed(MemoryHost.fail(host, "issues", down)));

const unclear = new MemoryHost.Unclear({ applies: true });
yield * MemoryHost.update((host) => Result.succeed(MemoryHost.trouble(host, "comment", unclear)));
```

- `fail(host, name, error)` makes every read of that kind fail with the error, until `answer(host, name)`.
- `trouble(host, name, trouble)` makes every write of that kind fail, until `clear(host, name)`. A trouble is
  `HostUnavailable`, `HostRefused`, `HostUnreadable`, or `Unclear({ applies })`, which fails `WriteMayHaveApplied` and
  keeps the write only when `applies` is true. The first three fail every write of that kind before the host's rule
  runs. Under `Unclear` the rule runs first, so a write the rule refuses still fails with its own error.

## Watch a read change

`CodeHost.watch(read)` is a stream: the current answer first, then each different answer, until you stop reading or a
read fails. On the memory host each change through its controls reaches it at once. `MemoryHost.watch(read)` is the
same watch, for a test that holds `MemoryHost` but not `CodeHost`. See [How to watch a read](watch-a-read.md).

## Keep it out of product code

The memory host's controls change the host at will, so it belongs only in tests. To hold that line with lint, add an
oxlint `no-restricted-imports` rule that refuses `@kalfa/codehost/memory` outside test files, test support files,
`*Test.ts` files and fixtures.
