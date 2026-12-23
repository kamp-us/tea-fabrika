---
"@kalfa/git": minor
---

The git adapter needs Git 2.39 or newer. A layer no longer opens on Git 2.38: it fails with `GitTooOld`, `needs: "2.39"`, since `patchId` always needed 2.39. Every call now works on Git 2.39, merges included, with the answer a newer Git gives: `mergeTrees`, `rebase`, `squash` and `mergeCommit` no longer fail with `GitTooOld` there. The new `check` asks whether a layer would open on this computer's Git before there is a repository.
