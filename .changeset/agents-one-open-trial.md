---
"@kalfa/agents": minor
---

What `makeApart` of `@kalfa/agents/mac` is given takes one more field that may be left out, `oneOpen`, for one disposable trial with inert files. All agents of the project then share one container, and one conversation is open in it at a time. Another agent's question waits, and starts by itself about a minute after the last answer of the one before, in that agent's own session. Without the field nothing changes: each job has a container of its own. `make`, the Program API and every setting have no such field.
