---
"@kalfa/program": patch
---

`Process.terminateChild` ends a child whose version is not installed any more, with the children that wait with it. Before, it answered `NotChild`, so whoever started it could not free its name after an update.
