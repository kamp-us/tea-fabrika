---
"@kalfa/os": minor
---

A project opens while a job that was cut still waits for its host. The job keeps its id, says `working` in the job list and goes on when the host answers. A deploy of the start file answers at once for a service that still waits so, and joins a start that was cut in the program's first `init`.
