# Values

The values every call takes and answers. Each entry point holds Effect Schemas and the types they decode to. A schema
with a brand, such as `CommitId`, makes a plain `string` a type error where the branded value is asked for.

## `@kalfa/git/CommitId`

| Export            | Is                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CommitId`        | Schema for a commit id: 40 lowercase hex digits, with nothing around it. Uppercase is refused, and the text is never trimmed. Branded `@kalfa/git/CommitId`. |
| `CommitId` (type) | The decoded id. Equality is plain string equality.                                                                                                           |
| `from(text)`      | `Result<CommitId, BadCommitId>`. Reads a commit id from outside text.                                                                                        |
| `BadCommitId`     | Tagged error `{ text }`: the text is not a commit id.                                                                                                        |

## `@kalfa/git/Ref`

| Export                        | Is                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RefName`                     | Schema for a ref's full name, such as `refs/heads/main`, by the rules of `git check-ref-format`: it starts with `refs/` and has two parts or more; no part is empty, `.` or `..`, starts with `.` or ends with `.lock`; the name has no `..`, `@{` or `//`, does not end with `/` or `.`, and holds no control character, space, `~ ^ : ? * [ \` or lone surrogate. Branded `@kalfa/git/RefName`. |
| `BranchName`                  | Schema for a branch's own name, the text after `refs/heads/`, such as `main`. With `refs/heads/` in front it is a `RefName`. It does not start with `-` and is not `HEAD`. Branded `@kalfa/git/BranchName`.                                                                                                                                                                                       |
| `Ref`                         | Schema class `{ name: RefName, commit: CommitId }`: a name that points at one commit.                                                                                                                                                                                                                                                                                                             |
| `from(text)`                  | `Result<RefName, BadRefName>`.                                                                                                                                                                                                                                                                                                                                                                    |
| `branch(text)`                | `Result<BranchName, BadBranchName>`.                                                                                                                                                                                                                                                                                                                                                              |
| `toRef(name)`                 | The ref of a branch: `main` gives `refs/heads/main`. A branch named `refs/heads/x` gives `refs/heads/refs/heads/x`.                                                                                                                                                                                                                                                                               |
| `fromRef(name)`               | `Option<BranchName>`: the branch a ref names, or none when the ref sits outside `refs/heads/` or its rest cannot be a branch name. Only the first `refs/heads/` is a prefix.                                                                                                                                                                                                                      |
| `Order`                       | git's order for ref names: by their UTF-8 bytes, as `git for-each-ref` sorts.                                                                                                                                                                                                                                                                                                                     |
| `inTheWay(ref, among)`        | `Option<RefName>`: the first ref of `among`, by `Order`, that git cannot hold beside `ref`. A ref is in the way when it is a folder of `ref` (`refs/heads/a` for `refs/heads/a/b`) or sits in `ref`'s folder. A name that only starts with the same text (`refs/heads/ax`) is not, and `ref` itself is not.                                                                                       |
| `BadRefName`, `BadBranchName` | Tagged errors `{ text }`.                                                                                                                                                                                                                                                                                                                                                                         |

## `@kalfa/git/Commit`

| Export      | Is                                                                                                                                                                                                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Commit`    | Schema class `{ id, tree, parents, author, committer, message }`. `tree` is a `TreeId`. `parents` are in git's order, so a merge commit's first parent is the line it was made on. `message` is the text after the blank line, with no trim and its trailing newline kept. |
| `Signature` | Schema class `{ name, email, at }`: who wrote a commit, or who made it, with a time. git's word for an author or committer line, not a cryptographic signature.                                                                                                            |
| `Name`      | Schema for a signature's name: no `<`, `>`, line break or NUL. It may be empty and keeps a space at either end.                                                                                                                                                            |
| `Email`     | Schema for a signature's email: no `>`, line break or NUL.                                                                                                                                                                                                                 |
| `Time`      | Schema `{ seconds, offset }`: whole seconds since 1970, from 0 to `Number.MAX_SAFE_INTEGER`, and an `Offset`.                                                                                                                                                              |
| `Offset`    | Schema for a time zone offset as git writes it, such as `+0530`. Kept as text, since `-0000` and `+0000` are two values and give two commit ids.                                                                                                                           |

## `@kalfa/git/Tree`

| Export   | Is                                                                                                                                        |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `TreeId` | Schema for a tree id: lowercase hex, as a commit id is. Branded `@kalfa/git/TreeId`.                                                      |
| `BlobId` | Schema for a blob id, the same shape. Branded `@kalfa/git/BlobId`.                                                                        |
| `Path`   | Schema for where a file sits in a tree: parts joined by `/`. Branded `@kalfa/git/Path`. See below.                                        |
| `Mode`   | `"100644"` (a file), `"100755"` (an executable file) or `"120000"` (a link, whose content is its target). A submodule is not a mode here. |
| `Entry`  | Schema class `{ mode, blob }`: what a tree holds at one path.                                                                             |

A `Path` has no empty part, no `.` or `..`, no NUL and no lone surrogate. No part is a name `git fsck` reads as `.git`:
any letter case, trailing spaces and dots, a `:` stream, the characters an HFS volume ignores (U+200C to U+200F, U+202A
to U+202E, U+206A to U+206F, U+FEFF) and the short name `git~1`. Everything else git allows is allowed, such as a space,
a line break, a leading `-` and a part named `__proto__`. A host may still refuse a path for another reason, such as a
link at `.gitmodules`: that check is not here.

## `@kalfa/git/Diff`

| Export                                                             | Is                                                                                                                                                                 |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PatchId`                                                          | Schema for a patch id, the name of a change: lowercase hex. Branded `@kalfa/git/PatchId`.                                                                          |
| `FileChange`                                                       | `New` `{ path, after, content }`, `Deleted` `{ path, before, content }` or `Modified` `{ path, before, after, content }`. `before` and `after` are `Entry` values. |
| `Content`                                                          | `Text` `{ lines }` or `Binary` `{}`. `Binary` holds no line: read the file by its blob ids.                                                                        |
| `Line`                                                             | `Removed` `{ at, text }` or `Added` `{ at, text }`.                                                                                                                |
| `Diff` (type)                                                      | `ReadonlyArray<FileChange>`, sorted by the path's UTF-8 bytes. `[]` means the two commits hold the same files.                                                     |
| `New`, `Deleted`, `Modified`, `Text`, `Binary`, `Removed`, `Added` | The schemas of each case.                                                                                                                                          |

### A diff's lines

A file made a link, or a link made a file, is one `Modified`, with every old line removed and every new line added. A
line keeps its own end (`"b\n"`, `"b\r\n"`), and a last line with no newline has none, so `x` and `x\n` are two edits.
`at` counts from 1, in the old file for a removed line and in the new file for an added one. In a block of changed lines
the removed lines come first. A mode-only change and an empty new file are `Text` with no lines, and so is a binary file
whose bytes did not change. Renames and copies are never found: a rename is a deleted file and a new one. A file is
binary when it has a NUL byte in its first 8000 bytes.

### What a patch id counts

Two changes have one patch id when they have the same paths, the same lines added and removed, each with its own line
end, and the same mode changes. A mode counts only where it is new, gone or changed. Where a line sits, the lines around
it and the blob ids of a text file do not count, so one edit gives one id on any base. Whitespace counts, and so does a
line's end. A binary file counts by its blobs before and after, and a file that changes kind (a file made a link)
counts once. Paths compare by their UTF-8 bytes.

An id compares only with ids the same adapter gave: `/process` takes them from git's `patch-id --verbatim`, and
`/memory` hashes the change itself, so the two never match. `/process` feeds `patch-id` the output of
`diff-tree -p -U0 --no-renames`.
