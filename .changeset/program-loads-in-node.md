---
"@kalfa/program": patch
---

`@kalfa/program/cloudflare` loads in plain Node, so a deploy tool such as Alchemy can load a Worker that uses it. A runner
object still runs only in a Worker: making one where `cloudflare:workers` does not load throws, with the load's failure as
the error's cause.
