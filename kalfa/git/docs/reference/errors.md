# Errors

Every failure is a tagged error, a Schema `TaggedError` class with `_tag` set to its name. Catch one with
`Effect.catchTag("RefMoved", ...)` or several with `Effect.catchTags({ ... })`.

## From `@kalfa/git/Repository`

| Error              | Fields              | Means                                                                                                                                                          |
| ------------------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NoSuchCommit`     | `id`                | The repository holds no commit with that id: it is missing, or names a tree, a blob or a tag.                                                                  |
| `NoSuchTree`       | `id`                | The repository holds no tree with that id.                                                                                                                     |
| `RefNotCommit`     | `ref`, `points`     | A ref points at something that is not a commit: `points` is `"symbolic"`, `"tag"`, `"tree"` or `"blob"`.                                                       |
| `UnreadableCommit` | `id`, `reason`      | A commit's `"message"`, `"author"` or `"committer"` is not UTF-8, or a `"header"` is malformed.                                                                |
| `HistoryTooShort`  | none                | The repository is shallow, or a fetched remote's history is cut, so a call that reads history cannot know its answer.                                          |
| `TooMany`          | `limit`, `most`     | An answer would hold more `"commits"`, `"refs"` or `"files"` than its limit, `most`.                                                                           |
| `DiffTooLarge`     | `most`              | The changed files hold more bytes, before and after, than `limits.diff`.                                                                                       |
| `UnclearBase`      | `bases`             | A range has no one merge base: none (no common history) or several (a criss-cross), sorted by id.                                                              |
| `NotUtf8`          | `path`              | A file read as text, or a changed text file in a diff, has bytes that are not UTF-8.                                                                           |
| `NotAFile`         | `path`, `holds`     | A path holds no file: `holds` is `"folder"`, `"link"` or `"submodule"`. `path` is plain text, since `diff` names a submodule as git prints it.                 |
| `FileTooLarge`     | `path`, `most`      | A file holds more than `limits.blob` bytes: too large to read, or, given to `editTree`, to read back.                                                          |
| `PathInTheWay`     | `path`, `other`     | A new file cannot be made at `path` because `other`, a file the edit keeps or adds, sits where `path` needs a folder.                                          |
| `TooLarge`         | `id`, `most`        | A commit object is larger than `limits.bytes`.                                                                                                                 |
| `NulInMessage`     | none                | A commit's message holds a NUL byte, which git refuses to write.                                                                                               |
| `TooLargeToWrite`  | `most`              | A commit to write would be larger than `limits.bytes`.                                                                                                         |
| `RefMoved`         | `ref`, `at`         | A ref is not where the caller said: at another commit, gone, or there when the caller said it was not. `at` is where it was when refused, none when gone.      |
| `RefInTheWay`      | `ref`, `other`      | A ref cannot be made because `other` is a folder of it or sits in its folder.                                                                                  |
| `Conflict`         | `paths`             | A merge could not combine these paths: each once, sorted by UTF-8 bytes, never empty.                                                                          |
| `CannotRebase`     | `reason`, `commits` | `"merge"`: the merge commits among the own commits. `"root"`: the commits with no parent. Sorted by id, never empty.                                           |
| `TimedOut`         | `after`             | A call took longer than its limit, `after`: `limits.remote` for `fetch`, `limits.time` for every other call.                                                   |
| `GitUnavailable`   | `reason`            | git could not answer. `reason` is one of the four below, and is also the error's JavaScript `cause`.                                                           |
| `NoRepository`     | `path`              | The path holds no git repository. Only building a `/process` layer fails with it.                                                                              |
| `GitTooOld`        | `found`, `needs`    | git is older than a call needs. A layer fails with it directly (`needs: "2.38"`); `mergeTrees` fails `GitUnavailable` with it as the reason (`needs: "2.40"`). |

The reasons of `GitUnavailable`:

| Reason       | Fields           | Means                                                                                    |
| ------------ | ---------------- | ---------------------------------------------------------------------------------------- |
| `NotStarted` | `cause`          | The git binary could not start.                                                          |
| `Exited`     | `code`, `stderr` | git ended with a code no call reads as an answer. `stderr` keeps at most `limits.bytes`. |
| `Unreadable` | `cause`          | What git printed could not be read.                                                      |
| `GitTooOld`  | `found`, `needs` | As above.                                                                                |

## From the other entry points

| Error                | Entry point    | Fields                  | Means                                                                                                                                                                                                                                 |
| -------------------- | -------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BadCommitId`        | `/CommitId`    | `text`                  | The text is not a commit id.                                                                                                                                                                                                          |
| `BadRefName`         | `/Ref`         | `text`                  | The text is not a ref name.                                                                                                                                                                                                           |
| `BadBranchName`      | `/Ref`         | `text`                  | The text is not a branch name.                                                                                                                                                                                                        |
| `NoChange`           | `/CommitEdit`  | none                    | `commitEdit`'s edit changes no file, so nothing was written.                                                                                                                                                                          |
| `NeedsMode`          | `/CommitEdit`  | none                    | `readEdit`'s commit adds an executable, changes a mode, or touches a link, which an edit cannot carry.                                                                                                                                |
| `UnrelatedHistories` | `/MergeCommit` | none                    | `mergeCommit`'s two commits share no history.                                                                                                                                                                                         |
| `SeveralMergeBases`  | `/MergeCommit` | `bases`                 | `mergeCommit`'s two commits have more than one merge base, sorted by id.                                                                                                                                                              |
| `NoSuchRemote`       | `/Remote`      | `remote`                | This repository's config has no remote of that name.                                                                                                                                                                                  |
| `BadRemoteUrl`       | `/Remote`      | `remote`, `reason`      | A named remote's config holds `"several"` URLs, or one `Remote.Url` `"refused"`. It never holds the configured text, which may hold a password.                                                                                       |
| `FetchFailed`        | `/Remote`      | `url`, `code`, `stderr` | git could not fetch: no repository there, no way to reach it, or the credential was refused; or the fetch was strict and git refused an object. `stderr` keeps at most `limits.bytes`, with the credential scrubbed out.              |
| `BadHeader`          | `/Bundle`      | `reason`                | The bytes do not start with a bundle's header that [`header`](bundle.md) takes: `"format"`, `"needs"`, `"ref"` or `"unended"` says which part.                                                                                        |
| `WorktreeRefused`    | `/Worktree`    | `reason`                | A worktree or its bundle is not one to take, `Worktree.Refused` in code: [`"worktree"`, `"bundle"`, `"parent"`, `"order"`, `"mode"`, `"path"`, `"text"` or `"size"`](worktree.md#refused). It holds nothing the worktree or git said. |
| `NoCredential`       | `/Credentials` | `url`                   | The `Credentials` service could not give a credential for the URL.                                                                                                                                                                    |
| `BadStore`           | `/memory`      | `reason`                | A memory store git would refuse: `"missing-parent"`, `"missing-commit"`, `"ref-conflict"`, `"missing-tree"` or `"path-conflict"`.                                                                                                     |
