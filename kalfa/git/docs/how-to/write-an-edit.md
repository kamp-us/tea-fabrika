# How to write an edit and commit it

An edit is a `Repository.Edit`: a map from each path to its new bytes, or to `"absent"` for a file that should not
exist. The same map is what `@kalfa/codehost` takes as a host commit's changes, so one edit works on a repository and on
a host.

## Build the map

```ts
import * as Commit from "@kalfa/git/Commit";
import * as CommitEdit from "@kalfa/git/CommitEdit";
import type { CommitId } from "@kalfa/git/CommitId";
import type * as Ref from "@kalfa/git/Ref";
import * as Repository from "@kalfa/git/Repository";
import * as Tree from "@kalfa/git/Tree";
import { Effect, Option, Schema } from "effect";

const path = Schema.decodeSync(Tree.Path);
const utf8 = (text: string) => new TextEncoder().encode(text);

const changes: Repository.Edit = new Map<Tree.Path, Uint8Array | "absent">([
  [path("config/app.toml"), utf8("port = 4000\n")],
  [path("config/old.toml"), "absent"],
]);
```

- A replaced file keeps its mode, so an executable script stays executable. A new file is `100644`.
- `"absent"` on a path that holds nothing is no change, so `editTree` takes the same edit twice. Through `commitEdit`,
  the second time fails `NoChange`.
- A folder left with no files goes.
- An edit cannot replace or remove a link, and cannot put a file below a file it keeps: see
  [How to handle a refused edit or ref move](handle-refusals.md).

## Commit it and move the branch

```ts
const author = new Commit.Signature({
  name: "Ada",
  email: "ada@example.test",
  at: { seconds: 1767225600, offset: "+0000" },
});

const adopt = (main: Ref.RefName, at: CommitId) =>
  Effect.gen(function* () {
    const repo = yield* Repository.Repository;
    const commit = yield* CommitEdit.commitEdit({
      parent: at,
      changes,
      message: "Use port 4000\n",
      author,
    });
    yield* repo.moveRef({ ref: main, from: Option.some(at), to: commit.id });
    return commit;
  });
```

`commitEdit` writes one commit on `at` and moves nothing. `moveRef` moves `main` only if it is still at `at`. The
committer is the settings' one, at the clock's time; the author is yours. An edit that changes nothing fails `NoChange`
and writes nothing.

## Make the tree only

If you want the tree without a commit, to compare it or to write a commit with other parents, call `editTree`:

```ts
const treeOnly = (at: CommitId) =>
  Effect.gen(function* () {
    const repo = yield* Repository.Repository;
    return yield* repo.editTree(at, changes); // TreeId: the base's own tree when nothing changes
  });
```

Then write the commit yourself with `repo.writeCommit({ tree, parents, author, message })`. See
[`editTree`](../reference/repository.md#edittree) for the order of its checks.
