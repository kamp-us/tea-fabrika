// The stand-in for a Durable Object's storage, on `node:sqlite`, so the Ledger object's laws run in Node on every pull request (ticket 2088). It keeps the
// platform's rules the probes measured (`Probe.integration.test.ts`, R2): `exec` refuses `BEGIN`, `COMMIT`, `ROLLBACK`, `SAVEPOINT` and `RELEASE` with the
// platform's own message, and `PRAGMA encoding` with `SQLITE_AUTH`; a transaction is `transactionSync`, which commits when its closure returns and rolls back
// when it throws, throwing again. It is handed to Alchemy's own `fromDurableObjectState`, so Alchemy's wrapper and the patch run as written.
//
// It can break as the plan's class (f) says: throw on the `n`-th `exec`, as `transactionSync` begins, or at its commit, with a value a law hands it.
import { DatabaseSync } from "node:sqlite";
import * as Cloudflare from "@alchemy.run/cloudflare";
import type * as cf from "@cloudflare/workers-types";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Effect, Layer } from "effect";

/** What the platform says to a transaction statement sent through `exec` (R2). */
const TRANSACTION_REFUSED =
  "To execute a transaction, please use the state.storage.transaction() or state.storage.transactionSync() APIs instead of the SQL BEGIN TRANSACTION or SAVEPOINT statements.";

/** What the platform says to a pragma it does not allow (R2). */
const NOT_AUTHORIZED = "not authorized: SQLITE_AUTH";

const TRANSACTION_WORDS = /^\s*(BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/iu;

const PRAGMA_ENCODING = /^\s*PRAGMA\s+encoding\b/iu;

/** Where a break is put: the `n`-th `exec` after it is armed, `transactionSync` before its closure, or at its commit. */
export type BreakPoint =
  | { readonly at: "exec"; readonly n: number }
  | { readonly at: "begin" }
  | { readonly at: "commit" };

/** A value the platform hands `exec`: what the adapter binds. */
type Binding = string | number | null;

/** One stand-in storage: the platform's object, a healthy read of its table, and its break switch. */
export interface StandIn {
  /** The platform's state, as Alchemy's bridge gives it to a class. */
  readonly state: Cloudflare.DurableObjectState["Service"];
  /** Every row of the ledger's table, in the log's order, read past the platform: what the storage holds whatever the ledger says. */
  readonly rows: () => ReadonlyArray<Readonly<Record<string, unknown>>>;
  /** The `exec` and `transactionSync` calls since the last arming or reset. */
  readonly counted: () => { readonly execs: number; readonly transactions: number };
  readonly reset: () => void;
  /** Throws `thrown` once, at `point`, counted from now. */
  readonly arm: (point: BreakPoint, thrown: unknown) => void;
  /** Whether the armed break was thrown. */
  readonly fired: () => boolean;
  readonly close: () => void;
}

/** The text encoding of the stand-in's database: the platform's is UTF-8 (R2); UTF-16 is a database the Ledger must refuse. */
export type Encoding = "UTF-8" | "UTF-16le";

/** A value as the platform answers it: a whole number as a number, and a BLOB as an `ArrayBuffer`. */
const platformValue = (value: unknown): cf.SqlStorageValue => {
  if (typeof value === "bigint") {
    return Number(value);
  }

  if (value instanceof Uint8Array) {
    return value.slice().buffer;
  }

  return typeof value === "string" || typeof value === "number" || value === null ? value : String(value);
};

const platformRow = (row: Readonly<Record<string, unknown>>): Record<string, cf.SqlStorageValue> =>
  Object.fromEntries(Object.entries(row).map(([key, value]) => [key, platformValue(value)]));

/** A new, empty stand-in storage, as the platform gives a new object. */
export const makeStandIn = (encoding: Encoding = "UTF-8"): StandIn => {
  const db = new DatabaseSync(":memory:");

  db.exec(`PRAGMA encoding = '${encoding}'`);

  let execs = 0;
  let transactions = 0;
  let armed: { readonly point: BreakPoint; readonly thrown: unknown } | undefined = undefined;
  let fired = false;

  const fireAt = (here: (point: BreakPoint) => boolean) => {
    if (armed !== undefined && here(armed.point)) {
      const { thrown } = armed;

      armed = undefined;
      fired = true;

      throw thrown;
    }
  };

  const exec = (query: string, ...bindings: ReadonlyArray<Binding>) => {
    execs += 1;
    fireAt((point) => point.at === "exec" && point.n === execs);

    if (TRANSACTION_WORDS.test(query)) {
      throw new Error(TRANSACTION_REFUSED);
    }

    if (PRAGMA_ENCODING.test(query)) {
      throw new Error(NOT_AUTHORIZED);
    }

    const rows = db
      .prepare(query)
      .all(...bindings)
      .map(platformRow);
    const cursor: Pick<cf.SqlStorageCursor<Record<string, cf.SqlStorageValue>>, "toArray" | "one" | "columnNames"> = {
      toArray: () => [...rows],
      one: () => {
        const [first] = rows;

        if (first === undefined) {
          throw new Error("Expected exactly one result from SQL query, but got no results.");
        }

        return first;
      },
      columnNames: rows[0] === undefined ? [] : Object.keys(rows[0]),
    };

    return cursor;
  };

  const transactionSync = <T>(closure: () => T): T => {
    transactions += 1;
    fireAt((point) => point.at === "begin");
    db.exec("BEGIN");

    try {
      const answer = closure();

      fireAt((point) => point.at === "commit");
      db.exec("COMMIT");

      return answer;
    } catch (thrown) {
      if (db.isTransaction) {
        db.exec("ROLLBACK");
      }

      throw thrown;
    }
  };

  const storage: Pick<cf.DurableObjectStorage, "transactionSync"> & {
    readonly sql: Pick<cf.SqlStorage, "databaseSize"> & { readonly exec: typeof exec };
  } = {
    transactionSync,
    sql: {
      exec,
      get databaseSize() {
        return 0;
      },
    },
  };

  const raw: Pick<cf.DurableObjectState, "storage" | "id" | "exports" | "waitUntil"> = {
    // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a stand-in for the platform's storage, with only the members Alchemy's SQL and transactionSync reach
    storage: storage as unknown as cf.DurableObjectStorage,
    // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a stand-in for the platform's object id, which the Ledger never reads
    id: { name: "stand-in", toString: () => "stand-in", equals: () => false } as unknown as cf.DurableObjectId,
    exports: {},
    waitUntil: () => undefined,
  };

  return {
    // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a stand-in for the platform's object state, with only the members Alchemy's wrapper reads when it is made
    state: Cloudflare.fromDurableObjectState(raw as unknown as cf.DurableObjectState),
    rows: () =>
      db
        .prepare(
          "SELECT position, stream, revision, id, arrived_at, type, body, metadata FROM ledger_entries ORDER BY position",
        )
        .all(),
    counted: () => ({ execs, transactions }),
    reset: () => {
      execs = 0;
      transactions = 0;
    },
    arm: (point, thrown) => {
      execs = 0;
      transactions = 0;
      fired = false;
      armed = { point, thrown };
    },
    fired: () => fired,
    close: () => db.close(),
  };
};

/** The runtime context Alchemy's bridge gives an object's calls: the stand-in's names nothing the Ledger reads. */
const runtime: RuntimeContext["Service"] = {
  Type: "stand-in",
  id: "stand-in",
  env: {},
  get: () => Effect.undefined,
  set: (id) => Effect.succeed(id),
};

/** The services a Ledger object's class has, over `standIn`. */
export const objectServices = (standIn: StandIn): Layer.Layer<Cloudflare.DurableObjectState | RuntimeContext> =>
  Layer.mergeAll(Layer.succeed(Cloudflare.DurableObjectState, standIn.state), Layer.succeed(RuntimeContext, runtime));

/** A new stand-in for the scope, closed after. */
export const standInScoped = (encoding: Encoding = "UTF-8") =>
  Effect.acquireRelease(
    Effect.sync(() => makeStandIn(encoding)),
    (made) => Effect.sync(() => made.close()),
  );
