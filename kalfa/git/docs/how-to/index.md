# How-to guides

Each guide does one real task, for someone who already knows the basics. If you have not used the package yet, start
with the [tutorial](../tutorials/first-commit.md).

## Edits and branch moves

These are the calls `@kalfa/codehost` builds on: its host commit takes git's commit ids, branch names, paths and edit,
and fails with git's errors.

- [How to turn outside text into commit ids, branches and paths](turn-text-into-names.md): check a request's text once,
  where it comes in.
- [How to write an edit and commit it](write-an-edit.md): replace and remove files, commit them on a parent, and move the
  branch only from where you read it.
- [How to handle a refused edit or ref move](handle-refusals.md): turn `NoChange`, `NotAFile`, `PathInTheWay`,
  `RefMoved` and `RefInTheWay` into answers, and read again after a lost race.
- [How to refuse the paths git refuses, in a host that is not git](check-an-edit-for-another-host.md): run
  `CommitEdit.check` over your own tree listing.

## Repositories

- [How to open a repository on disk](open-a-repository.md): build the `/process` layer and read why it would not open.
- [How to test against a repository in memory](test-with-a-memory-store.md): seed a store, and play a second writer in a
  test.
- [How to take the work of a program you do not trust](take-an-untrusted-worktree.md): give it a private worktree, and
  take out exactly what it holds.
- [How to fetch from a remote](fetch-from-a-remote.md): by name or URL, with no credential or a token, and in a test.

## Reading and landing

- [How to read a file, and what changed between two commits](read-files-and-changes.md): `readText`, `readFiles`,
  `readEdit`, `diff` and patch ids.
- [How to land a branch by merge, rebase or squash](land-a-branch.md): make the commits, then move the ref.
