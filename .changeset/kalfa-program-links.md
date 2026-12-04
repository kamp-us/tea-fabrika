---
"@kalfa/program": minor
---

Links and exit signals: `Process.link` and `Process.unlink` tie and untie the step's own pid to another, `Process.exit` sends `shutdown`
or `kill` to a pid, and a program traps exits by listing `Process.Exit` among its inputs. The plain service takes `link(name, caller)`,
`unlink(pid, caller)` and `exit(pid, signal, { id, caller? })`. `Process.ExitReason`, `ExitSignal`, `Exit`, `LinkAnswer` and `NoProc`
are the new schemas; the exit message is tagged `exit`.
