# `Bundle`

What `@kalfa/git/Bundle` reads: the header of a bundle, the file `git bundle create` writes.

## `header(start, ref)`

`Result<Header, BadHeader>`

Reads the first bytes of a bundle's file, a `Uint8Array`, and answers the one commit the bundle needs and the commit
`ref`, a `RefName`, is at in it. It runs no git and reads no file: the caller gives it a first part of the file with a
size it chooses, or the whole file. The bytes after the header are not read.

A [`fetch`](repository.md#fetch) of a bundle answers the ref it was asked for and says nothing of other refs the bundle
holds. So before a fetch of a bundle that a program you do not trust made, read the header, and go on only when it says
what you expect. The header is what the file claims: a strict fetch checks the objects.

### What it takes

These lines, each ended by a line feed, in this order:

1. `# v2 git bundle`, whose ids are sha1. Or `# v3 git bundle` and then one line, `@object-format=sha1` or
   `@object-format=sha256`.
2. One needed commit: `-`, its id, and then nothing or a space and any text. git writes the commit's subject there, so
   the text may hold any byte but NUL, a tab or a carriage return included, and need not be UTF-8.
3. One ref: its id, a space, and exactly the asked name.
4. The empty line.

An id is lowercase hex, 40 characters for sha1 and 64 for sha256. Everything else is refused, also what git reads: no
needed commit or several, several refs, a filter, a capital letter in an id, and a space or a carriage return at the end
of a line, which git drops. A header this accepts, git reads the same.

| Export      | Is                                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `header`    | The function above.                                                                                                                                                |
| `Header`    | `{ format, needs, commit }`: `"sha1"` or `"sha256"`, the needed commit's id and the ref's commit. The ids are plain text, since a `CommitId` holds a sha1 id only. |
| `BadHeader` | Tagged error `{ reason }`, below. It holds no text of the bundle.                                                                                                  |

| `reason`    | Means                                                                                                                |
| ----------- | -------------------------------------------------------------------------------------------------------------------- |
| `"format"`  | The first line, or the object format of a v3 bundle, is not one of those above.                                      |
| `"needs"`   | There is not exactly one well-formed needed commit where it belongs.                                                 |
| `"ref"`     | There is not exactly one well-formed ref with the asked name, or no empty line right after it.                       |
| `"unended"` | Every whole line was good and the bytes end before the empty line: the file is cut, or its first part was too small. |
