---
"@kalfa/program": minor
---

Each step's output entry is kept under one id, `end:<delivery id>`, a `shown` and a `refused` alike (they were `shown:<delivery id>` and `refused:<delivery id>`). So a `refused` whose answer was lost is no longer followed by a `shown` for the same step. A page reads the entry's body, not its id, so a page that does needs no change.
