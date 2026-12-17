# How to refuse the paths git refuses, in a host that is not git

If you write an adapter that edits a tree it does not hold as git, such as a code host's API, use `CommitEdit.check` so
it refuses exactly the edits `editTree` refuses, with the same errors. `@kalfa/codehost`'s adapters do this.

## Say what the base tree holds

`check` asks one question of your tree: what is at this path? Answer it with a `CommitEdit.At`, a function from a path to
`"file"`, `"folder"`, `"link"`, `"submodule"` or `undefined` for nothing.

```ts
import * as CommitEdit from "@kalfa/git/CommitEdit";
import type * as Repository from "@kalfa/git/Repository";
import * as Tree from "@kalfa/git/Tree";
import { Result, Schema } from "effect";

// What your host's tree holds, by path, however you read it: a file listing from its API, say.
const listed = new Map<string, CommitEdit.Kind>([
  ["README.md", "file"],
  ["docs", "folder"],
  ["docs/guide.md", "file"],
  ["latest", "link"],
]);

const at: CommitEdit.At = (path) => listed.get(path);
```

A file is mode 100644 or 100755. A mode-120000 entry is a link.

## Check the edit before you send it

```ts
const path = Schema.decodeSync(Tree.Path);
const bytes = new TextEncoder().encode("x\n");

const edits: ReadonlyArray<Repository.Edit> = [
  new Map([[path("docs/new.md"), bytes]]), // ok
  new Map([[path("latest"), bytes]]), // NotAFile { path: "latest", holds: "link" }
  new Map([[path("docs"), bytes]]), // NotAFile { path: "docs", holds: "folder" }
  new Map([[path("README.md/x"), bytes]]), // PathInTheWay { path: "README.md/x", other: "README.md" }
  new Map<Tree.Path, Uint8Array | "absent">([
    [path("README.md"), "absent"],
    [path("README.md/x"), bytes],
  ]), // ok
];

for (const edit of edits) {
  const checked = CommitEdit.check(edit, at);
  console.log(Result.isSuccess(checked) ? "ok" : checked.failure);
}
```

The last edit passes: a file removed and a file added below it makes the file a folder, which git allows.

`check` answers a `Result`. In an Effect, `yield* Effect.fromResult(CommitEdit.check(changes, at))`. It checks paths
only: making the tree, and refusing an edit that changes nothing with `NoChange`, are your adapter's own work.
