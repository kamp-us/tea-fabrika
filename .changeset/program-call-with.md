---
"@kalfa/program": minor
---

A host can run a process call with its own services in place of all the caller has in reach: `ProcessLedger.callWith(services)(process.startChild(...))`. A call made in a step still acts for whoever that step works for.
