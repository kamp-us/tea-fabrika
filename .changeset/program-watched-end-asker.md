---
"@kalfa/program": patch
---

Under an installation guard, a step that handles another process's end acts for the person its process was working for when it began to watch. The guard's `input` may answer `{ metadata }`: the step is allowed, and acts for that metadata.

A guard's `consume` may give the last message of a job it ends its own metadata. When that metadata holds a `signal`, the guard's `input` is asked before the step, and when it refuses, the step does not run and the job still ends.
