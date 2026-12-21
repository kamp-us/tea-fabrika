---
"@kalfa/program": minor
---

A `Program.Provider` call can fail with `BindingUnavailable` when the host finds no provider for the call's role now,
or none the caller may reach. The failure carries the role. The same call can be tried again, so a program can wait for
its provider to come back.
