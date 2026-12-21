---
"@kalfa/program": minor
---

Use `ProcessLedger.readStepPosition` to find the saved answer of an applied step.
Pass that position to `ProcessLedger.publications` to read only earlier events,
including answers confirmed after the step.
