---
"@kalfa/program": minor
---

Timers: `Process.startTimer` and `Process.cancelTimer` in a step or an init, kept with the process's state, each due timer one step on a `Process.Timeout { ref, at }`, and `Program.Listed<Process.Timeout>` so a program that sets a timer lists the Timeout among its inputs.
