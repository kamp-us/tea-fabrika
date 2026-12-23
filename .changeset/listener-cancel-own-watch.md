---
"@kalfa/fabrika": patch
---

The listener cancels a watch only for the one who asked for it: the job that did, a script and its steps being one job, or, when no job did, the person or agent. Anybody else's `cancel` changes nothing. A host says who asked through the Reader's new optional `fromAsker`, and on a host without it no `cancel` counts.
