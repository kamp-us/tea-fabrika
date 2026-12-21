---
"@kalfa/program": minor
---

Use `ProcessLedger.recover` on an exclusively owned Ledger to resume registered processes with new pids. A restart preserves each process's id, journal, unread mail, pending tasks and timer deadlines. A deferred tool can read `ProcessLedger.Recipient` to identify the process that requested the work.
