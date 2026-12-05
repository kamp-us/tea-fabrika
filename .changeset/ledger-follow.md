---
"@kalfa/ledger": minor
---

`RemoteLedger` gains `follow(stream, after)`: every entry past `after`, oldest first, each once, first the entries already kept, then each new one as it is kept, until the caller interrupts it. A caller that lost its follow follows again from the revision of the last entry it got. Every provider gives it: the memory and SQLite ledgers, the Ledger object's `layer` and `stub` follow by reading and waiting, through the new `followByWaiting`. Over a connection the command sends one `Follow` frame and the Ledger object's class pushes each entry as a `Line`, from one row per follow in a new table, `ledger_follows`, so nothing runs in the object while a page follows. Each delivery is one `ledger.push` span. `LedgerTest.follows` holds the laws.
