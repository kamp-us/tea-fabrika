---
"@kalfa/codehost": minor
---

`CodeHost` can watch a read: `watch(read)` gives the answer now, then each answer that differs from the last one given,
until the caller stops or a read fails with the error `get` gives. The memory host gives each change. GitHub reads again
after each `github.poll-interval`, and the local host after each `codehost.local.poll-interval`, a new setting on
`@kalfa/codehost/local` that defaults to one second. `CodeHost.make` takes a third argument, `Watching`, which says how a
host watches, and the local host's `settings` option now holds `pollInterval`.
