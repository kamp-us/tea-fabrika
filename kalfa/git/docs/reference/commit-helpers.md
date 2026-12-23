# `MergeCommit` and `CommitEdit`

Two helpers that write a whole commit, and one that reads a commit back as an edit. Each is written once over the
`Repository` service, so every adapter answers the same, and each needs `Repository` in its requirements. None moves a
ref: the caller points one at the commit with `moveRef`, only if it is still where the caller read it.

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

### `readEdit({ before, commit })`

`Effect<Edit, NeedsMode | NoSuchCommit | NotUtf8 | NotAFile | TooMany | DiffTooLarge | FileTooLarge | ..., Repository>`

Reads what `commit` changes on `before` as an `Edit`: each file that differs, with its bytes in `commit`, or `"absent"`
when `commit` does not hold it. Use it to send a commit that is already made somewhere that takes whole files, such as a
code host's API.

- `before` need not be the parent of `commit`. Two commits with the same files answer an empty edit.
- The edit made on `before` holds the files of `commit`, so `editTree(before, edit)` is `commit`'s own tree. One tree can
  differ: another tool can write an old mode such as `100664`, which reads as a plain file, and git writes it as `100644`.
- It asks `diff` and then `readFiles`, and fails as they do. So a submodule is `NotAFile`, a text file that is not UTF-8
  is `NotUtf8`, and a change past a [limit](settings.md) fails.
- `NeedsMode`, after `diff` answered and before a file is read, when the commit adds an executable, changes a mode, or
  adds, changes or removes a link. An edit makes a new file `100644` and keeps the mode of one it replaces.
- An edit that puts a file where `before` holds a folder is answered, and `editTree` refuses it with `NotAFile`.
- Its span is `git.readEdit`, with the spans of `diff` and `readFiles` below it.

### `readChanges({ before, commit })`

`Effect<Diff, NeedsMode | NoSuchCommit | NotUtf8 | NotAFile | TooMany | DiffTooLarge | ..., Repository>`

Reads which files `commit` changes on `before`, when an edit can carry them all. Use it to refuse a commit before any of
its files is read, such as when several commits must all go or none.

- It answers what `diff` answers, and fails `NeedsMode` exactly when `readEdit` does. A submodule is `NotAFile`.
- It cannot tell that a file is past the size [limit](settings.md), or that `before` holds a folder where `commit` has a
  file.
- Its span is `git.readChanges`, with the span of `diff` below it.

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
| `readChanges` | The function above.                                                                                            |
| `readEdit`    | The function above.                                                                                            |
| `check`       | The function above.                                                                                            |
| `Kind` (type) | `"file" \| "folder" \| "link" \| "submodule"`: what a tree holds at one path. A file is mode 100644 or 100755. |
| `At` (type)   | `(path: string) => Kind \| undefined`: what the base tree holds at a path, or nothing.                         |
| `NeedsMode`   | Tagged error, no fields.                                                                                       |
| `NoChange`    | Tagged error, no fields.                                                                                       |
