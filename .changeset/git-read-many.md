---
"@kalfa/git": minor
---

`Repository.readFiles` reads many files of one commit in one call, so 300 files no longer take a few git commands each. `CommitEdit.readEdit` reads a commit as an `Edit`: each file it changes on another commit, whole. It fails with the new `NeedsMode` when the commit adds an executable, changes a mode or touches a link, since an edit cannot carry that. An adapter of your own needs a `readFiles` too.
