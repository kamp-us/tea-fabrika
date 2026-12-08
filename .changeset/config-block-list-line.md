---
"@kalfa/config": patch
---

A setting written as `[[name]]` blocks now has the line of its first block in its origin and in a refusal's place, so `config list` and a refused joined list name the line, not line 0 or none. A record written only by deeper `[a.b]` headers now gets a line too, where `config list` printed line 0 before.
