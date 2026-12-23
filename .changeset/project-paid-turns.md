---
"@kalfa/os": minor
---

A project says once what a paid turn may cost: `ProjectPrograms.turns` gives its budget and its tickets' facts. Every host in the list now gets `host.turns` ready made, with `own` always there, so an `install` calls `host.turns.ask(...)` and no longer `host.turns(hosts)`. A project that leaves `turns` out starts no paid turn. `host.opened` is done once the whole project is open, and interrupts whoever waits when it does not open. `ListedHost` is the type of such a host.
