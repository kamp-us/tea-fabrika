// Q1: every suite of `LedgerTest.test-support.ts` passes on the SQLite ledger over node:sqlite, a new in-memory `DatabaseSync` for each run, with `suite`, `transactions` and `spans`
// again under `wrap()`. Its own file, so it runs beside the better-sqlite3 suites and the SQLite ledger's own laws.
import { everySuite } from "./Sqlite.test-support.ts";

// Q1. Plant: give an entry's position from its revision, so A1 fails (the primary key refuses the second entry); list streams with `LIKE ? || '%'`, so N1
// fails (letter case is ignored). Publishing the grown count before the commit is Q5's plant: on a healthy database no suite can tell it apart.
// scenario: one call of each suite on node:sqlite; the suites carry the generated laws.
everySuite("node:sqlite");
