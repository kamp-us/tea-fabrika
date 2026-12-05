---
"@kalfa/program": minor
---

Run processes in Durable Objects that sleep between wakes. `@kalfa/program/cloudflare` gives `RunnerObject(options)`, a
class an app binds as a SQLite Durable Object, one place per object, and `start(runner, spec)`. A runner wakes after a
start, when the Ledger's Waker calls it, and at its one alarm; each wake runs what is due from the journal and the inbox
on the Ledger and keeps nothing in memory. In a step, `Process.send`, `Process.whereis` and timers work; supervised
programs and the other `Process` calls do not run there yet.
