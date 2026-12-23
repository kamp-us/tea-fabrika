---
"@kalfa/git": minor
---

Every call of the git adapter works on Git 2.38 and 2.39, merges included, with the answer a newer Git gives. `mergeTrees`, `rebase`, `squash` and `mergeCommit` no longer fail with `GitTooOld` there. The new `check` asks whether a layer would open on this computer's Git before there is a repository.
