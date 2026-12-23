---
"@kalfa/git": minor
---

`Worktree.PATH` names the folders where a worktree's scripts look for `git`. Check the Git found there before you call `Worktree.seed`, since it can be another one than your own `PATH` finds.
