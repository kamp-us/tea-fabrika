---
"@kalfa/program": minor
---

Use `ProcessLedger.restartAfter([0, 100, 500])` to give a versioned local root service three automatic restarts. Each number is a wait in milliseconds. Reopening the runner keeps the remaining waits and the deadline for any restart already owed. A successful step or a typed refusal restores the full allowance.
