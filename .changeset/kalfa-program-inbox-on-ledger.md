---
"@kalfa/program": minor
---

A process's inbox on the ledger. On `ProcessLedger.layer`, each process reads `inbox/<process name>` as its input, and `Process.send`
folds the name's facts and appends once, under `send:<base64url of the sender>:<key>` in a step or the caller's id outside one.
`InboxLedger.LiveNameAdmission` checks the same facts inside each inbox append, so a process that ends during a send keeps nothing.
`InboxLedger.Stamp` fills Program's slot, the reply link and the writer's clock. A supervised death now writes `exited` with `down`, then
`owed` or `ended`. `ProcessLedger.layer` takes `recheck` and `answer` as duration text. The one-message queue inside a process is now
called its feed.
