---
"@kalfa/os": minor
---

A host can tell which patch sets of a change its own requests made. `ChangeHosts` has `patchSets`, which reads
every patch set of a change with its commit and the account that pushed it, when the host knows one. `judgeSets`
says of each patch set whether a request of the change's writer made it.
