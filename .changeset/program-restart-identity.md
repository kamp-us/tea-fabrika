---
"@kalfa/program": minor
---

A local start assigns a stable `Process.Id` before init. A restart keeps that id, the journal and owned children. Use `Process.startChildren` for ordered flow steps, `monitor({ name, pid })` to watch one life and `terminateChild({ name, id })` to stop only the observed child.
