---
"@kalfa/program": minor
---

A process that ran out of restarts and is kept, such as an installed service, now takes mail that is addressed to that exact start. The mail waits in its inbox and is read once when the process gets another life. Mail without an address is still refused, and so is mail for an earlier start or for a process that was stopped or closed. A send through the stdio inbox to such a process now succeeds, where it failed with `NoProcess` before: the mail waits until the process gets another life, so success does not mean that anything has read it.
