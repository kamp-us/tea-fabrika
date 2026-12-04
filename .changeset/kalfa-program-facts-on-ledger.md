---
"@kalfa/program": minor
---

Keep each process's life on the Ledger, so every place finds every process. `@kalfa/program/ledger` is now an index of
`JournalLedger`, `ProcessLedger` and `SupervisorLedger`: import `{ JournalLedger }` where you imported the module whole.
`ProcessLedger.layer({ place })` writes a `started` and an `exited` fact per life on `processes/<process name>` and answers `whereis`
from them; `ProcessLedger.readRegistry` lists every live process. `SupervisorLedger.layer` keeps restarts and stops on
`supervisor/<process name>`.
