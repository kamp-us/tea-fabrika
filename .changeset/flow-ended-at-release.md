---
"@kalfa/program": patch
---

A process started with `role: "flow"` is now told as ended once everything it started has ended and its name is free.
Before, `ProcessLedger.publications` and `ProcessLedger.hostedPublications` told it as soon as its own run ended, ahead
of its steps. Any other process is told as before, and so is a flow that ends with its own final event. A flow the host holds after its last restart is still told at once.
