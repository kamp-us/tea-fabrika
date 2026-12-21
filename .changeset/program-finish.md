---
"@kalfa/program": minor
---

Use `yield* Process.finish` in an input handler to end a process after its last successful step. The process keeps the step's writes, emits its final output if declared, and takes no further input. A child that finishes on its own exits with `normal`.
