---
"@kalfa/git": minor
---

`strays` of `@kalfa/git/Worktree` says whether a worktree's repository has a branch, a tag, a stash or any other ref beside `work`, a second worktree or the repository of a submodule. A snapshot does not show them, so ask it before you delete a worktree. It reads the refs as files, runs no git and never answers with a name. It fails `Refused` with `worktree` when the refs may be somewhere else or could not be read.
