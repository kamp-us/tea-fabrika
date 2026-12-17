// The stand-in for a Durable Object's storage, on `node:sqlite`, so the Ledger object's laws run in Node on every pull request (ticket 2088). It keeps the
// platform's rules the probes measured (`Probe.integration.test.ts`, R2): `exec` refuses `BEGIN`, `COMMIT`, `ROLLBACK`, `SAVEPOINT` and `RELEASE` with the
// platform's own message, and `PRAGMA encoding` with `SQLITE_AUTH`; a transaction is `transactionSync`, which commits when its closure returns and rolls back
// when it throws, throwing again. It is the platform's own shape, with nothing of Alchemy's around it (ticket 3221): `layer` takes `storage` as the
// platform hands it to a class, and a class takes `state` as its `ctx`.
//
// It can break as the plan's class (f) says: throw on the `n`-th `exec`, on the first `exec` of a query that matches, as the `n`-th `transactionSync`
// begins, or at its commit, with a value a law hands it. It records the work the Ledger object hands `waitUntil`, reads the parked waits' and the follows'
// tables past the platform, and gives the object a Waker that records each wake (ticket 2089), unless a law hands it another.
import { DatabaseSync } from "node:sqlite";

import type * as cf from "@cloudflare/workers-types";
import { Effect, Layer } from "effect";

import { type Wake, Waker } from "./Waker.ts";

/** What the platform says to a transaction statement sent through `exec` (R2). */
const TRANSACTION_REFUSED =
  "To execute a transaction, please use the state.storage.transaction() or state.storage.transactionSync() APIs instead of the SQL BEGIN TRANSACTION or SAVEPOINT statements.";

/** What the platform says to a pragma it does not allow (R2). */
const NOT_AUTHORIZED = "not authorized: SQLITE_AUTH";

const TRANSACTION_WORDS = /^\s*(BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/iu;

const PRAGMA_ENCODING = /^\s*PRAGMA\s+encoding\b/iu;

/**
 * Where a break is put: the `n`-th `exec` after it is armed, the first `exec` whose text matches, or the `n`-th `transactionSync` (the first when left out)
 * before its closure or at its commit.
 */
export type BreakPoint =
  | { readonly at: "exec"; readonly n: number }
  | { readonly at: "query"; readonly matching: RegExp }
  | { readonly at: "begin"; readonly n?: number }
  | { readonly at: "commit"; readonly n?: number };

/** A value the platform hands `exec`: what the adapter binds. */
type Binding = string | number | null;

/** One stand-in storage: the platform's object, a healthy read of its table, and its break switch. */
export interface StandIn {
  /** The platform's storage, as a class reaches it at `ctx.storage`. */
  readonly storage: cf.DurableObjectStorage;
  /** The platform's state, as it hands it to a class's constructor. */
  readonly state: cf.DurableObjectState;
  /** Every row of the ledger's table, in the log's order, read past the platform: what the storage holds whatever the ledger says. */
  readonly rows: () => ReadonlyArray<Readonly<Record<string, unknown>>>;
  /** Every row of the parked waits' table, by reader and stream, read past the platform. */
  readonly parked: () => ReadonlyArray<Readonly<Record<string, unknown>>>;
  /** Every row of the follows' table, by reader and ref, read past the platform. */
  readonly follows: () => ReadonlyArray<Readonly<Record<string, unknown>>>;
  /** Writes one row of the parked waits' table past the platform, keeping the lower `after`, as a broken build could have left it. */
  readonly plant: (row: {
    readonly reader: string;
    readonly stream: string;
    readonly after: number;
  }) => void;
  /** Writes one row of the follows' table past the platform, as another reader's follow would have left it. */
  readonly plantFollow: (row: {
    readonly reader: string;
    readonly ref: number;
    readonly stream: string;
    readonly after: number;
  }) => void;
  /** The `exec` and `transactionSync` calls since the last arming or reset. */
  readonly counted: () => { readonly execs: number; readonly transactions: number };
  /** The text of each `exec` since the last arming or reset, in order. */
  readonly queries: () => ReadonlyArray<string>;
  /** Settles once every piece of work handed to `waitUntil` so far has settled. */
  readonly background: () => Promise<void>;
  /** The wakes the stand-in's own Waker was handed, in order. */
  readonly wakes: () => ReadonlyArray<Wake>;
  /** Records one wake, as the stand-in's own Waker does. */
  readonly record: (wake: Wake) => void;
  readonly reset: () => void;
  /** Throws `thrown` once, at `point`, counted from now. */
  readonly arm: (point: BreakPoint, thrown: unknown) => void;
  /** Whether the armed break was thrown. */
  readonly fired: () => boolean;
  readonly close: () => void;
}

/** The text encoding of the stand-in's database: the platform's is UTF-8 (R2); UTF-16 is a database the Ledger must refuse. */
type Encoding = "UTF-8" | "UTF-16le";

/** A value as the platform answers it: a whole number as a number, and a BLOB as an `ArrayBuffer`. */
const platformValue = (value: unknown): cf.SqlStorageValue => {
  if (typeof value === "bigint") {
    return Number(value);
  }

  if (value instanceof Uint8Array) {
    return value.slice().buffer;
  }

  return typeof value === "string" || typeof value === "number" || value === null
    ? value
    : String(value);
};

const platformRow = (row: Readonly<Record<string, unknown>>): Record<string, cf.SqlStorageValue> =>
  Object.fromEntries(Object.entries(row).map(([key, value]) => [key, platformValue(value)]));

/** A new, empty stand-in storage, as the platform gives a new object. */
const makeStandIn = (encoding: Encoding = "UTF-8"): StandIn => {
  const db = new DatabaseSync(":memory:");

  db.exec(`PRAGMA encoding = '${encoding}'`);

  let execs = 0;
  let transactions = 0;
  let queries: Array<string> = [];
  const handed: Array<Promise<unknown>> = [];
  const wakes: Array<Wake> = [];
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
    queries.push(query);
    fireAt(
      (point) =>
        (point.at === "exec" && point.n === execs) ||
        (point.at === "query" && point.matching.test(query)),
    );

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
    const cursor: Pick<
      cf.SqlStorageCursor<Record<string, cf.SqlStorageValue>>,
      "toArray" | "one" | "columnNames"
    > = {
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

    const nth = transactions;

    fireAt((point) => point.at === "begin" && (point.n ?? 1) === nth);
    db.exec("BEGIN");

    try {
      const answer = closure();

      fireAt((point) => point.at === "commit" && (point.n ?? 1) === nth);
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

  // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a stand-in for the platform's storage, with only the members the Ledger reaches
  const platform = storage as unknown as cf.DurableObjectStorage;
  const raw: Pick<cf.DurableObjectState, "storage" | "id" | "waitUntil"> = {
    storage: platform,
    // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a stand-in for the platform's object id, which the Ledger never reads
    id: {
      name: "stand-in",
      toString: () => "stand-in",
      equals: () => false,
    } as unknown as cf.DurableObjectId,
    waitUntil: (promise) => {
      handed.push(promise);
    },
  };

  return {
    storage: platform,
    // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a stand-in for the platform's object state, with only the members a Ledger object reads
    state: raw as unknown as cf.DurableObjectState,
    rows: () =>
      db
        .prepare(
          "SELECT position, stream, revision, id, arrived_at, type, body, metadata FROM ledger_entries ORDER BY position",
        )
        .all(),
    parked: () =>
      db.prepare("SELECT reader, stream, after FROM ledger_parked ORDER BY reader, stream").all(),
    follows: () =>
      db
        .prepare("SELECT reader, ref, stream, after FROM ledger_follows ORDER BY reader, ref")
        .all(),
    plant: (row) => {
      db.prepare(
        "INSERT INTO ledger_parked (reader, stream, after) VALUES (?, ?, ?) ON CONFLICT (reader, stream) DO UPDATE SET after = min(after, excluded.after)",
      ).run(row.reader, row.stream, row.after);
    },
    plantFollow: (row) => {
      db.prepare("INSERT INTO ledger_follows (reader, ref, stream, after) VALUES (?, ?, ?, ?)").run(
        row.reader,
        row.ref,
        row.stream,
        row.after,
      );
    },
    counted: () => ({ execs, transactions }),
    queries: () => [...queries],
    background: async () => {
      for (let seen = 0; seen < handed.length; seen = handed.length) {
        await Promise.allSettled(handed.slice(seen));
      }
    },
    wakes: () => [...wakes],
    record: (wake) => {
      wakes.push(wake);
    },
    reset: () => {
      execs = 0;
      transactions = 0;
      queries = [];
    },
    arm: (point, thrown) => {
      execs = 0;
      transactions = 0;
      queries = [];
      fired = false;
      armed = { point, thrown };
    },
    fired: () => fired,
    close: () => db.close(),
  };
};

/** A Waker that records each wake in the stand-in, and reaches no reader. */
const recordingWaker = (standIn: StandIn): Layer.Layer<Waker> =>
  Layer.succeed(Waker, Waker.of({ wake: (wake) => Effect.sync(() => standIn.record(wake)) }));

/** The app's services a Ledger object's layer needs over `standIn`: its Waker, which records each wake unless a law hands its own. */
export const objectServices = (
  standIn: StandIn,
  waker: Layer.Layer<Waker> = recordingWaker(standIn),
): Layer.Layer<Waker> => waker;

/** A new stand-in for the scope, closed after. */
export const standInScoped = (encoding: Encoding = "UTF-8") =>
  Effect.acquireRelease(
    Effect.sync(() => makeStandIn(encoding)),
    (made) => Effect.sync(() => made.close()),
  );
