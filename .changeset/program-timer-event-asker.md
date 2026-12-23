---
"@kalfa/program": patch
---

An event that a step publishes when its timer fires names whoever asked for the timer, as a send and a child from that step already do. Before, it named nobody, so whoever waited for it could not tell whose right to use, and refused. Events saved before this fix are read the same way.
