---
"@kalfa/program": minor
---

`Process.send`: one process sends another a message by name, as a tool in a step and as a plain service with an id outside one. A message
to a name owed a restart is kept for the next life; any other name with no live process fails `Process.NoProcess`.
