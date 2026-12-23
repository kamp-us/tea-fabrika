---
"@kalfa/os": minor
---

A delivery can end without a merge. `Deliveries` now also answers `replaced`, `own`, `withdrawn` and `failed`: another commit took the place of the asked one, by somebody else or by the delivery's own job, somebody took it out of the queue, or it conflicts or lost a required check. It first takes its own request out of the queue, so nothing it asked for merges after it said so, and it waits while a merge of that commit that has begun can still land, whoever queued it. A merge that got there first is still told as `landed`.

The binding of a delivery takes `within`, which says whether a process sits inside a job. `QueueHosts` gives the waiting entry whole, and gains `patchSets`, `withdrawn`, `begun` and `withdrawer`. `Publications.madeBy` says who made the patch set that holds a commit.
