---
"@kalfa/ledger": patch
---

An append refuses a body whose JSON text does not read back, as it already does for metadata: `BadEntry` for the `body`. A raw number too big for JavaScript, such as `JSON.rawJSON("1e999")`, was kept before, and then every read of its stream failed. Reads from the memory ledger cost less: the text of an entry is checked once, when it is written.
