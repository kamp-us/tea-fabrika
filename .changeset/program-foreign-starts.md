---
"@kalfa/program": patch
---

`ProcessLedger.recover` and `recoverOn` no longer refuse a Ledger that holds the starts of another registry. They take back only the starts of their own place and, with a `root`, only those that lead to a parent. Every other start keeps its rows as they are. `ProcessLedger.foreignStarts` names those starts.
