---
"@kalfa/os": minor
---

A host can tell which patch sets of a change its own requests made. `ChangeHosts` has `patchSets`, which reads
every patch set of a change with its commit and the account that pushed it, when the host knows one. `judgeSets`
says of each patch set whether a request of the change's writer made it.
It fails with `invalid` for a writer that has no saved request on that branch.

`ChangeHosts.commit` answers `NoText` for a commit that is there and whose text can never be read. No request made
such a commit, so `judgeSets` calls it outside, and a publish that finds one on its branch ends as `moved`.

A host that publishes can `wake` a process that sent it a request. The process gets `@wake`, which holds nothing, and
asks its host for the news.
