---
"@kalfa/program": minor
---

A declared program can set its own timers: `Program.implement` takes an optional `timeout` handler, and each fired timer
runs it as one step. `Program` also hands out effect's `Clock`, `DateTime` and `Duration`.
