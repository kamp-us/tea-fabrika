# How to handle a refused edit or ref move

Committing an edit and moving a branch can be refused for a handful of reasons, each a tagged error with the facts in
its fields. `@kalfa/codehost` passes the same errors through from a host, so one handler serves both.

| Error          | When                                                                                           | Fields          |
| -------------- | ---------------------------------------------------------------------------------------------- | --------------- |
| `NoSuchCommit` | The parent is not a commit of this repository.                                                 | `id`            |
| `NotAFile`     | A changed path holds a folder, a link or a submodule, or passes through a link or a submodule. | `path`, `holds` |
| `PathInTheWay` | A new file would sit below a file the edit keeps or adds.                                      | `path`, `other` |
| `NoChange`     | The edit changes no file.                                                                      | none            |
| `RefMoved`     | The branch is not where you said: moved, gone, or there when you said new.                     | `ref`           |
| `RefInTheWay`  | A new branch cannot be made because another ref is a folder of it, or sits in its folder.      | `ref`, `other`  |

## Turn each into an answer

```ts
import * as Commit from "@kalfa/git/Commit";
import * as CommitEdit from "@kalfa/git/CommitEdit";
import type { CommitId } from "@kalfa/git/CommitId";
import type * as Ref from "@kalfa/git/Ref";
import * as Repository from "@kalfa/git/Repository";
import { Effect, Option } from "effect";

declare const changes: Repository.Edit;
declare const author: Commit.Signature;

const adopt = (main: Ref.RefName, at: CommitId) =>
  Effect.gen(function* () {
    const repo = yield* Repository.Repository;
    const commit = yield* CommitEdit.commitEdit({
      parent: at,
      changes,
      message: "Adopt\n",
      author,
    });
    yield* repo.moveRef({ ref: main, from: Option.some(at), to: commit.id });
    return { _tag: "Committed", id: commit.id } as const;
  }).pipe(
    Effect.catchTags({
      NoChange: () => Effect.succeed({ _tag: "Unchanged" } as const),
      NoSuchCommit: (e) => Effect.succeed({ _tag: "Refused", why: `no commit ${e.id}` } as const),
      NotAFile: (e) =>
        Effect.succeed({ _tag: "Refused", why: `${e.path} holds a ${e.holds}` } as const),
      PathInTheWay: (e) =>
        Effect.succeed({ _tag: "Refused", why: `${e.other} is in the way of ${e.path}` } as const),
      RefInTheWay: (e) =>
        Effect.succeed({ _tag: "Refused", why: `${e.other} is in the way of ${e.ref}` } as const),
      RefMoved: () => Effect.succeed({ _tag: "Moved" } as const),
    }),
  );
```

What is left in the error channel are the limits, a bad message and git itself failing: `FileTooLarge`, `NulInMessage`,
`TooLargeToWrite`, `NoSuchTree`, `TooLarge`, `UnreadableCommit`, `GitUnavailable` and `TimedOut`.

## On `RefMoved`, read again

`RefMoved` means someone else moved the branch between your read and your move. Nothing changed: your commit is in the
repository with no ref on it. Read the branch again with `readRefs`, and decide whether the edit still applies to the
new tip. If it does, commit it again on the new tip.

## On `TimedOut` from `moveRef`, read again too

A `moveRef` that ends in `TimedOut` may have moved the ref. Read it before you try again.

See [errors](../reference/errors.md) for every failure of the package.
