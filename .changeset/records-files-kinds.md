---
"@kalfa/records": minor
---

`kalfa records check` is gone, with its map and runbook checks, their four codes (`records/map-too-long`,
`records/missing-heading`, `records/unlinked-runbook`, `records/dangling-link`) and the `./Finding` entry point; lychee
checks a repo's Markdown links now. `check` is no verb anymore, so a kind may be named `check`. Nothing in the package
starts a process to list records.

A record kind may name its records with globs: `files = ["**/GLOSSARY.md"]` in place of `path`, written from the folder
of the file that names it, `!` first to leave files out. A kind writes exactly one of the two. `RecordKind`'s `path` is
replaced by `files`, `{ _tag: "folder", path }` or `{ _tag: "globs", globs }`, and `RecordKind.files`, the folder
filter, is now `RecordKind.folderRecords`. A repo kind's records come from one walk from the repo root that skips `.git`
and what the root `.gitignore` ignores, so a file git ignores is no longer listed. `kalfa records` prints a globs kind's
globs, joined by one space, where a folder kind prints its folder.
