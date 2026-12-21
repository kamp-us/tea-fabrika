---
"@kalfa/codehost": minor
---

A polled watch can be woken. `Read.Wakes`, filled like `Read.Reads`, says what wakes each kind of read, and
`CodeHost.Watching.Polled(every, wakes)` reads at once on a wake, then waits again; with no `wakes` it polls as before.
`@kalfa/codehost/github`'s `layer` and `granted` take `{ deliveries }`, webhook deliveries the app already checked with
`Webhook.verify` and the new `CodeHostGitHub.events`: a delivery wakes the watches it touches, and the poll stays
underneath.
