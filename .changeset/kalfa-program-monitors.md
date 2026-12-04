---
"@kalfa/program": minor
---

Monitors: `Process.monitor` and `Process.demonitor`, as tools in a step and as a plain service with a caller outside one; a pid ends with
an exit reason (`Process.ExitReason`), and a watcher that lists `Process.Down` gets one down message when a pid it monitors ends, or
`noproc` at once for a name with no live pid. `Supervisor.Defect` is the `defect` case of the exit reason.
