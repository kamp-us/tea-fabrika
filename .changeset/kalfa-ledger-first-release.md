---
"@kalfa/ledger": minor
---

First release: an append-only log of entries in named streams, with Effect. The Ledger and RemoteLedger services, its
ids, entries, settings and errors, stamps and admissions; a ledger in memory (`/memory`), on a synchronous SQLite the
app owns (`/sqlite`), in a Durable Object class an app extends on Cloudflare (`/cloudflare`), and the remote ledger
over a signed-in connection (`/transport`). `@kalfa/transport` is an optional peer that `/transport` and `/cloudflare`
load: the class serves the remote ledger itself when given a `signIn`, and answers 404 without one.
