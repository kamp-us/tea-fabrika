# `MergeCommit` and `CommitEdit`

Two helpers that write a whole commit. Each is written once over the `Repository` service, so every adapter makes the
same commit, and each needs `Repository` in its requirements. Neither moves a ref: the caller points one at the answer
with `moveRef`, only if it is still where the caller read it.

## `@kalfa/git/MergeCommit`

### `mergeCommit({ ours, theirs, author, message })`

`Effect<Commit, UnrelatedHistories | SeveralMergeBases | Conflict | ..., Repository>`

Finds the merge base with `mergeBases`, merges with `mergeTrees`, and writes the commit with `writeCommit`. `ours` is
the line the merge is made on and `theirs` the line that joins it.

- Parents `[ours, theirs]`, the merged tree, the caller's `author` and `message` as given, and the settings' committer
  at the clock's time.
- `UnrelatedHistories` when the two share no history. `SeveralMergeBases` naming the bases, sorted by id, on a
  criss-cross. `Conflict` when a path cannot be combined. Nothing is written when it fails.
- A `theirs` that `ours` already reaches still makes a commit, on `ours`' tree.
- Its span is `git.mergeCommit`.

| Export               | Is                        |
| -------------------- | ------------------------- |
| `mergeCommit`        | The function above.       |
| `UnrelatedHistories` | Tagged error, no fields.  |
| `SeveralMergeBases`  | Tagged error `{ bases }`. |

## `@kalfa/git/CommitEdit`

### `commitEdit({ parent, changes, message, author })`

`Effect<Commit, NoChange | NoSuchCommit | NotAFile | PathInTheWay | FileTooLarge | ..., Repository>`

Reads `parent`, makes the tree with `editTree(parent, changes)`, and writes the commit with `writeCommit`.

- One parent, `[parent]`, the caller's `author` and `message` as given, and the settings' committer.
- `NoChange`, writing nothing, when the tree is the parent's: no blob is new and no folder is made again. `NoChange`
  comes before the message is checked, so a NUL in the message of an edit that changes nothing is still `NoChange`.
- An edit `editTree` refuses fails with its error.
- A failure after `editTree`, such as a NUL in the message, can leave the edit's unreachable objects behind, as a
  refused merge commit can.
- Its span is `git.commitEdit`.

### `check(changes, at)`

`Result<void, NotAFile | PathInTheWay>`

The check `editTree` runs, for an adapter of another package that edits a tree it does not hold as git, such as a code
host's. It fails `NotAFile` for the first changed path, by UTF-8 bytes, that holds a folder, a link or a submodule, or passes through
a link or a submodule, removal included, then `PathInTheWay` for the first new file that sits below a file the edit keeps or below
another new file. A file removed and a file added below it is allowed, and `"absent"` on a path that holds nothing
passes.

| Export        | Is                                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------- |
| `commitEdit`  | The function above.                                                                                            |
| `check`       | The function above.                                                                                            |
| `Kind` (type) | `"file" \| "folder" \| "link" \| "submodule"`: what a tree holds at one path. A file is mode 100644 or 100755. |
| `At` (type)   | `(path: string) => Kind \| undefined`: what the base tree holds at a path, or nothing.                         |
| `NoChange`    | Tagged error, no fields.                                                                                       |
