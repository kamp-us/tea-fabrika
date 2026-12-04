---
"@kalfa/ledger": minor
---

First release: an append-only log of entries in named streams, with Effect. The Ledger and RemoteLedger services, its
ids, entries, settings and errors, stamps and admissions; a ledger in memory (`/memory`), on a synchronous SQLite the
app owns (`/sqlite`), and in a Durable Object class an app extends on Cloudflare (`/cloudflare`).
