---
"@kalfa/program": minor
---

`ProcessLedger.savedArgs(start, program)` reads the args a job was started with, as that program saved them, and starts
nothing. A record that the program cannot read is a defect. A host can ask before it recovers its jobs, and hold the one
job whose record does not read, in place of failing the whole recovery.
