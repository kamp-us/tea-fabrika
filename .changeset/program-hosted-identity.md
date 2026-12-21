---
"@kalfa/program": minor
---

Use `RegisteredRunnerObject` and `startHosted` from `@kalfa/program/cloudflare` to give each process its own Durable Object. A restart keeps the process id, journal and unread mail. Retry a start with the same request to recover its original answer after the name changes hands.
