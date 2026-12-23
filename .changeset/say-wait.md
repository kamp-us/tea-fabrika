---
"@kalfa/program": minor
---

A program can say what it waits for, in its own words. `Program.sayWait` puts them on an output, and the project's job list shows
each one after "Waiting for" while the process waits. A host reads them with `Program.waitsFrom`. They are no part of the
program's contract.
