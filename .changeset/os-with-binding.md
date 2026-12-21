---
"@kalfa/os": minor
---

A script's `with` now picks each path's service. A nested launch gets only the roles its script leaves open, a role
bound to an earlier step reaches that step, and `capabilities` resolves a step's provider on every call. A job whose
borrowed process was replaced waits for a serving replacement until its one recovery deadline (`BindingWait`, default
15 minutes), then ends with `BindingExpired`.
