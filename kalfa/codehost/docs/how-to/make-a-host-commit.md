# How to make a commit on a branch through the host

A host commit asks the host to make one commit from an edit and move a branch to it, with no clone. Give the commit you
saw the branch at, and the host moves the branch only if it is still there, as `git push --force-with-lease` does.

## Commit on a branch you read

```ts
import { CodeHost, HostCommit, Write } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import * as Tree from "@kalfa/git/Tree";
import { Effect, Schema } from "effect";

const branch = Schema.decodeSync(Ref.BranchName)("main");
const readme = Schema.decodeSync(Tree.Path)("README.md");
const old = Schema.decodeSync(Tree.Path)("OLD.md");

const update = (seen: CommitId) =>
  Effect.gen(function* () {
    const writer = yield* CodeHost.CommitWriter;
    const ask = new HostCommit.HostCommit({
      repository,
      on: new HostCommit.OnBranch({ branch, parent: seen }),
      changes: new Map<Tree.Path, Uint8Array | "absent">([
        [readme, new TextEncoder().encode("# Board\n")],
        [old, "absent"],
      ]),
      message: "Update the readme\n",
    });
    return yield* writer.write(Write.Write.commit(ask)); // the new commit's id
  });
```

- `changes` is git's own `Edit`: each path to its new bytes, or to `"absent"` to remove it. A replaced file keeps its
  mode; a new file is `100644`.
- The message is kept byte for byte. It must not be empty, or hold a NUL or a lone surrogate (half of a character, as
  cutting a text by its length can leave).
- There is no author, committer or time. The host makes the commit as the account that holds the access, at its own
  clock.

## Make a new branch

Use `NewBranch` with the commit the branch should start from:

```ts
const start = new HostCommit.NewBranch({
  branch: Schema.decodeSync(Ref.BranchName)("fix-typo"),
  parent: seen,
});
```

The write fails `RefMoved` if the branch exists, and `RefInTheWay` if another branch is in its way, such as `fix-typo/a`.

## Handle a refused commit

Each of these means nothing changed:

| Failure          | Means                                                                           | What to do                               |
| ---------------- | ------------------------------------------------------------------------------- | ---------------------------------------- |
| `NoSuchCommit`   | The parent is not a commit of this repository.                                  | Read the branch again.                   |
| `NotAFile`       | A changed path holds a folder, a link or a submodule, or passes through a link. | Fix the edit.                            |
| `PathInTheWay`   | A new file would sit below a file the edit keeps or adds.                       | Fix the edit.                            |
| `NoChange`       | The edit changes no file.                                                       | Nothing to commit.                       |
| `RefMoved`       | The branch is not where you said, or it exists when you said new.               | Read again and decide.                   |
| `RefInTheWay`    | Another branch is in the new branch's way.                                      | Pick another name.                       |
| `HostUnreadable` | An answer before the branch moved could not be read.                            | Report it: a retry gets the same answer. |

`HostUnavailable` and `HostRefused` also change nothing. Only `WriteMayHaveApplied` may have moved the branch: read the
branch back before you retry. A second write of the same ask fails `RefMoved`, since the branch already moved, so a
retry never puts two commits on the branch.

```ts
const safe = update(seen).pipe(
  Effect.catchTag("RefMoved", () => Effect.succeed("someone else moved the branch: read it again")),
);
```
