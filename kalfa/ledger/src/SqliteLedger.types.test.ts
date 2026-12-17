// Q3, the shape of the SQLite ledger's port: a synchronous SQLite fits it, an async one does not, and the two drivers' own classes fit their adapters as they
// are. It is checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and it
// must stay a compile error. The helpers hold the law's lines and take their values as parameters, so no value is declared out of thin air, and each `it`
// only names its helper, so the file also runs under vitest by path.
import type { DatabaseSync } from "node:sqlite";

import { expectTypeOf, it } from "@effect/vitest";
import type BetterSqlite3 from "better-sqlite3";
import type { Layer } from "effect";

import type { StorageFailed } from "./Errors.ts";
import type { Ledger, RemoteLedger } from "./Ledger.ts";
import * as SqliteLedger from "./SqliteLedger.ts";

// The Effect language service reports the same mistakes as the compiler on the lines below that must not compile. Its next-line switch, set between a
// `@ts-expect-error` and its line, also hides the compiler's unused-directive error, so a refusal that starts to compile would pass unseen. So the two
// checks are off for this file, where every such line is a law and each still has its `@ts-expect-error`.
// @effect-diagnostics missingEffectContext:off
// @effect-diagnostics missingEffectError:off

/** A row as a driver answers it. */
type Rows = ReadonlyArray<Readonly<Record<string, unknown>>>;

// Q3. Plant: type `run` as answering `unknown` (the Promise line compiles); widen `transaction` to `<A>(body: () => A) => A | Promise<A>` (the async
// transaction line compiles); drop `isTransaction` from `NodeSqlite` while the adapter reads it (`tsc` fails in the adapter).
const port = (
  node: DatabaseSync,
  better: BetterSqlite3.Database,
  rows: Rows,
  asyncRows: Promise<Rows>,
  run: (query: string, params: ReadonlyArray<SqliteLedger.Value>) => Rows,
) => {
  // A synchronous SQLite is a Database: a run that answers its rows at once, and a transaction that answers what its body returned.
  const synchronous: SqliteLedger.Database = { run: () => rows, transaction: (body) => body() };

  // @ts-expect-error a run that answers a Promise of rows, as an async SQLite's does (D1), is no Database
  const asyncRun: SqliteLedger.Database = { run: () => asyncRows, transaction: (body) => body() };

  // @ts-expect-error a transaction that answers a Promise is no Database
  const asyncTransaction: SqliteLedger.Database = { run, transaction: async (body) => body() };

  // Each driver's own class fits its adapter as it is, with no wrapper.
  const fromNode = SqliteLedger.fromNodeSqlite(node);
  const fromBetter = SqliteLedger.fromBetterSqlite3(better);

  expectTypeOf(fromNode).toEqualTypeOf<SqliteLedger.Database>();
  expectTypeOf(fromBetter).toEqualTypeOf<SqliteLedger.Database>();

  // The layer gives the Ledger and the RemoteLedger, may fail as StorageFailed when its table cannot be made, and needs nothing else.
  expectTypeOf(SqliteLedger.layer(synchronous)).toEqualTypeOf<
    Layer.Layer<Ledger | RemoteLedger, StorageFailed>
  >();

  return [asyncRun, asyncTransaction];
};

it("Q3 type: a synchronous SQLite is a Database and an async one is not, and DatabaseSync and better-sqlite3's Database fit their adapters", () => {
  // type: each line above is checked by the compiler; the helper is only named here.
  expectTypeOf(port).toBeFunction();
});
