---
"@kalfa/git": minor
---

`CommitEdit.readChanges` tells which files a commit changes on another one, and fails with `NeedsMode` when an edit cannot carry them. It reads no file, so you can refuse a commit before you read its files with `CommitEdit.readEdit`.
