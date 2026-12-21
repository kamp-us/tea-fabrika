---
"@kalfa/ledger": patch
---

A far read fails with `BadRow` if the app returns an entry from a different stream. It still gives the matching entries that arrived before the mismatch, and later calls can use the same connection.
