---
"@kalfa/program": minor
---

A need can list its service's optional members with `optional`, each by its own operation contract. `Program.make` does
not compile when an optional member of the service is not listed, or has another contract. `Program.inspect` shows them.
