---
"@kalfa/program": minor
---

A `Program.Provider` call can fail with `BindingUnavailable` when the host finds no provider for the call's role now,
or none the caller may reach. The failure carries the role. No call was made, so the same one can be tried again.
`Program.retryWhile` accepts such a call and waits for the provider to come back. A deferred tool waits the same way
before it hands its work off, unless its `error` schema lists the failure.
