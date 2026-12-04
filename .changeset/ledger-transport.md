---
"@kalfa/ledger": minor
---

`@kalfa/ledger/transport` gives the remote ledger over a connection to the app. `layer(log)` is the command's half: the `RemoteLedger` over a socket the app's gateway already signed in, naming the app's log or the span log once. `serve` is the app's half: it answers every call on the connection from `Logs`, which builds the app's log and the span log once. Calls run at the same time, a dropped connection is `Unreachable`, and each call's trace rides its frame. `@kalfa/transport` is an optional peer.
