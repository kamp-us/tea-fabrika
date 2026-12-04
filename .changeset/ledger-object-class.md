---
"@kalfa/ledger": minor
---

`@kalfa/ledger/cloudflare` gives the Ledger object's whole class: `LedgerObject(settings, { list, layer })` is a class an app extends, exports and binds as a
SQLite Durable Object. The entry point imports nothing of Alchemy: it uses the platform's own `cloudflare:workers` and types. `layer` now takes the object's
storage (`ctx.storage`) first. The four calls answer promises, and a read and a list answer a byte stream of JSON lines. `stub` takes the platform's own
namespace, and each call record carries the caller's `traceparent`. Alchemy's two packages are no longer peers.
