---
"@kalfa/codehost": minor
---

A queue entry can be taken out: `Write.withdraw({ request, change, commit, entry })` through the new `CodeHost.WithdrawWriter` names the ask that made it, and answers a `ChangeRequest.Withdrawal`: `Out` with the account that took it out, `Merged` with the merge that got there first, or `Pending` while a merge that may still land is on its way. An ask that never arrived is kept as taken out, so it makes no entry later. That ask then fails with the new `EntryWithdrawn`, which `QueueError` gains. Another request can queue the same change request again.

The local host gives the writer. `Queue.withdrawn(id)` answers the entries of a change request that were taken out, with who did it and under which request. `Queue.merge` settles what is pending: merged when the target branch holds the merge, out once the branch has moved on without it. An older version of this package cannot read an entry that was taken out, and merges nothing in that repository until it is replaced.
