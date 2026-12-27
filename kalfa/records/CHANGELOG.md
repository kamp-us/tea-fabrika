# @kalfa/records

## 0.2.0

### Minor Changes

- d3696df: `kalfa records check` is gone, with its map and runbook checks, their four codes (`records/map-too-long`,
  `records/missing-heading`, `records/unlinked-runbook`, `records/dangling-link`) and the `./Finding` entry point; lychee
  checks a repo's Markdown links now. `check` is no verb anymore, so a kind may be named `check`. Nothing in the package
  starts a process to list records.

  A record kind may name its records with globs: `files = ["**/GLOSSARY.md"]` in place of `path`, written from the folder
  of the file that names it, `!` first to leave files out. A kind writes exactly one of the two. `RecordKind`'s `path` is
  replaced by `files`, `{ _tag: "folder", path }` or `{ _tag: "globs", globs }`, and `RecordKind.files`, the folder
  filter, is now `RecordKind.folderRecords`. A repo kind's records come from one walk from the repo root that skips `.git`
  and what the root `.gitignore` ignores, so a file git ignores is no longer listed. `kalfa records` prints a globs kind's
  globs, joined by one space, where a folder kind prints its folder.

- b7e6834: `kalfa records search <wording>...` finds the records whose path or text holds a wording, by kind, then the deleted records whose path holds one, read from git. A person's private kinds for a repo (`records.repos` in their own file) are searched too. `kalfa records list <kind>` prints a kind's record lines without its prompt. New settings: `records.repos`, `search.deleted`, `search.left-out` and `search.lines`. New entries: `@kalfa/records/Search` and `@kalfa/records/History`. A kind may no longer be named `list` or `search`.

### Patch Changes

- Updated dependencies [9f11f59]
- Updated dependencies [7362cc9]
- Updated dependencies [22bb625]
- Updated dependencies [7362cc9]
- Updated dependencies [5681e0e]
- Updated dependencies [051deda]
- Updated dependencies [59bb556]
  - @kalfa/config@0.2.2
  - @kalfa/diagnostics@0.1.2
  - @kalfa/cli@0.2.0

## 0.1.1

### Patch Changes

- 110d87e: The package's `repository.directory` and `homepage` name `kalfa/records`, where its source lives. 0.1.0 named
  `fabrikalfa/records`, a folder that no longer exists.
- 54be585: A refused `records.kinds` now says its rule (two kinds of one name, a folder inside another, a bad name or folder) in place of "Its schema names no rule.".
- Updated dependencies [54be585]
  - @kalfa/config@0.2.1

## 0.1.0

### Minor Changes

- 3c52702: First release on npm: the `Records` service, the `kalfa records` subcommand and the checks on instruction files and runbooks, built with tsdown, with `docs/` and `src/`. It peers on `@kalfa/cli` and effect `^4.2.0`.

### Patch Changes

- Updated dependencies [3c52702]
- Updated dependencies [1e14792]
- Updated dependencies [92053d4]
  - @kalfa/cli@0.1.0
  - @kalfa/config@0.2.0
