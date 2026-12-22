---
"@kalfa/program": minor
---

Pass `"history"` as the fourth argument to `ProcessLedger.observation` to read saved events and turns without running the program's output callbacks. The returned `outputs` object is empty in this mode. Existing calls still compute outputs.
