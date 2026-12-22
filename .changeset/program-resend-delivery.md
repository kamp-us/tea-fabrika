---
"@kalfa/program": patch
---

A deferred hand-off that is sent again after a restart runs with the delivery it belongs to, so a service it calls can read `Program.Step` and the sender, as on the first try.
