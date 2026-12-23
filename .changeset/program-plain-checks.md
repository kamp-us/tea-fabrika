---
"@kalfa/program": patch
---

A program's plain checks now run with what the program is given. A plain check or a plain transform in the schema of a saved event, a message or a down message no longer runs beside the services of the host that reads it, and neither do the functions that give an event its words and say what an output waits for. They run with no service around them there. A flow that passes on what its step told runs that step's checks the same way.

This keeps services apart. It is no wall against hostile code, since all programs run in one process with the project.
