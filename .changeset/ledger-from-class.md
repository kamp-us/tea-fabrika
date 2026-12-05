---
"@kalfa/ledger": minor
"@kalfa/identity": minor
---

The Ledger object's class serves the remote ledger itself. `LedgerObject(settings, { ..., signIn })` takes signed-in WebSockets through Transport's gateway on the object's own sockets, serves the app's log over them, and parks a far wait under the connection's own reader, `@kalfa/ledger/connection/<id>`: a write past it pushes a `Wake` to that connection alone, and its rows go when the connection ends; that prefix is reserved. `@kalfa/ledger/cloudflare` now loads `@kalfa/transport`, an optional peer, so an app on it installs Transport. With no `signIn`, `fetch` answers 404. The class gains the platform's four socket slots (`Sockets`). `@kalfa/ledger/transport` gives `SignIn`, `Signed`, `VERSIONS` and `PING`, a `Wake { stream, revision }` frame, and `layer(log, { recheck })`, which asks a far wait again on a wake of its stream and at each recheck. `serve` and the class share one step for what a frame's value does. `@kalfa/identity/ledger` gives `signIn` and `LedgerAnswer`, the sign-in check an app passes the class: it checks the hello against the membership log on that Ledger and refuses `hands`.
