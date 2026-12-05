---
"@kalfa/program": minor
---

Add takeover: every open of a process's journal is counted on the journal itself, and the newest open owns it. An older copy's next save
is refused with the defect `Journal.TakenOver`, its pid ends with the exit reason `taken_over`, and supervise records a
`Supervisor.TakenOver` and never restarts on it; no down message, exit signal or `exited` fact follows. `Journal.layerMemory` now keeps
one log per journal key, so two raw runs of one program under one memory journal are one process. The journal on the ledger no longer
refuses a second open of a name in the same layer: the second open takes it over.
