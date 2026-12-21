---
"@kalfa/program": minor
---

An installed host can now check input, tool handoffs and child starts through the optional
`ProcessLedger.recoverOn` guard. A process can wait during recovery without blocking the
other processes it shares the ledger with.
