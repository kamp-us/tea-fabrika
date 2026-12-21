---
"@kalfa/program": minor
---

Catch `Process.SendConflict` alongside `Process.NoProcess` when retrying a send with changed arguments.
A registered reader takes only mail addressed to its own id. A host can bind registered sends to its
own admission transaction with `ProcessLedger.recover`.
