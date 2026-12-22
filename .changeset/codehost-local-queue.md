---
"@kalfa/codehost": minor
---

A host can be asked to merge a change request by itself: `Write.queue({ request, change, expected, terms })` through the new `CodeHost.QueueWriter` answers a `ChangeRequest.QueueEntry`. The host judges the commit by its own ref rule and by the terms sent with the ask, and fails `NotReady` with what is missing, or `AlreadyQueued` with the entry already there. `RefRule.Missing` gains `merge`: the commit conflicts with the target branch, so it is not queued. The same `request` answers its first entry; a refused ask is not saved under its `request`, so it is judged anew when sent again. `RefRule.changedPaths` reads the paths a change touches and the paths its merge changes, which can differ since Git follows a rename, and `RefRule.Pattern` is the schema of a path pattern.

The local host gives the queue writer. Its `RefRules` service holds one rule for each target branch, and `Queue.merge` stands in for the host's own merge: it judges the commit again, and after a crash finishes or judges anew, never merging twice, also when the merge commit it had saved is lost. `Queue.merged(id)` answers the entry a change request was merged from, since only that says which commit was merged. `Reviews.dismiss(id, reviewer)` takes back all of an account's answers on a change request. A file from before the queue gains its two new tables as it opens.
