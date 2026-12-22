---
"@kalfa/ledger": minor
---

A transaction's step gets a second argument, `prefix`, the one an admission already has. It names each stream's committed revision, so a step can keep what it worked out and read only newer rows next time. Steps that take one argument work as before.
