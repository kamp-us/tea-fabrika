---
"@kalfa/program": minor
---

Programs can use `Program.emit` to publish declared events in a successful step. Mark a final
event with `{ final: true }` to finish in that step. Hosts can read saved events and the latest
public outputs through `ProcessLedger.publications`.
