---
"@kalfa/program": minor
---

Add `Program.supervise`: a defect restarts a process on its own place by a restart `Schedule`, and the stream fails with the defect's
`Cause` when the Schedule ends. Add the `Supervisor` service, which records each restart and stop, and `@kalfa/program/memory`, which
keeps the records in memory.
