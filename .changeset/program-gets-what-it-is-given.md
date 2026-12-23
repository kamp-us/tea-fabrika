---
"@kalfa/program": minor
---

A host that installs programs can now say what each one is given. With `contextOf` on the installation of `ProcessLedger.recoverOn`, a process starts, starts again and reopens with what that function answers for its own program and the runtime's own parts. The effects that write and read its arguments, inputs, state and outputs run with the same services, and so does what they leave to clean up. The plain checks of its schemas still run beside the services of their caller. An installation without `contextOf` works as before.

`opened` on the installation is told, once the registry opens, what a program's outputs run with when they are read from outside: that answer, Effect's own settings and no `Process`, journal or supervisor from the runtime. A service that `contextOf` answers still does what it does. Pass it as `given` to `ProcessLedger.observation` or `ProcessLedger.publications`, and the outputs you read run with the program's services and not with yours.
