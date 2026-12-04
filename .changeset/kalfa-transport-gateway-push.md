---
"@kalfa/transport": minor
---

The gateway pushes to open connections from outside a handler. `upgrade({ tags })` gives a connection up to 9 `Tag`s, and `push(to, schema, value)` sends one value, as one frame, to every open connection a `Target` picks: a tag, or one connection's id. It asks the platform for the sockets every time, so it works after the object slept. `Hibernation.layer` now needs `ctx.getWebSockets` too, and the stand-in gains `accept(tags)` and `call(use)`.
