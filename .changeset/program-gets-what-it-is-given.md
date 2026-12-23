---
"@kalfa/program": minor
---

A host that installs programs can now say what each one gets. With `contextOf` on the installation of `ProcessLedger.recoverOn`, a process holds what that function answers for its own program and the runtime's own parts, and nothing of whoever starts it, sends to it, reads it or opens the project again. A program's arguments, saved state and outputs are written and read with the same services. An installation without `contextOf` works as before.

`opened` on the installation is told, once the registry opens, how to get all that a program is given. Pass that as `given` to `ProcessLedger.observation` or `ProcessLedger.publications`, and the outputs you read run with the program's services and not with yours.
