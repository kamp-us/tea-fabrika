// Q2: every suite of `LedgerTest.test-support.ts` passes on the SQLite ledger over better-sqlite3, a new in-memory `Database` for each run, with `suite`, `transactions` and `spans`
// again under `wrap()`. Its own file, so it runs beside the node:sqlite suites and the SQLite ledger's own laws.
import { everySuite } from "./Sqlite.test-support.ts";

// Q2. Plant: call `.all()` on every statement, a write too, so every append fails (A1); run `body` directly and not inside `db.transaction(body)`, so a thrown
// step keeps its appends (T3).
// scenario: one call of each suite on better-sqlite3; the suites carry the generated laws.
everySuite("better-sqlite3");
