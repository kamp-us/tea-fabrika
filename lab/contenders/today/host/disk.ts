/**
 * The product's SQLite ledger over a file, with a switch that kills it. Dead, every call throws, so nothing a dying
 * copy still tries can reach the file: what is stored is what was committed before the kill.
 */
import { DatabaseSync } from "node:sqlite";

import { defaults, type RemoteLedger, type Ledger, type StorageFailed } from "@kalfa/ledger";
import * as SqliteLedger from "@kalfa/ledger/sqlite";
import { InboxLedger } from "@kalfa/program/ledger";
import { Layer } from "effect";

export class Killed extends Error {}

/**
 * What counts as one storage call. `commit`: one write transaction, which is the only thing a crash can fall between.
 * `statement`: every statement sent to SQLite, reads and the parts of a transaction included.
 */
export type Grain = "commit" | "statement";

/** How many armed kills went off, so that a sweep can tell a kill survived from a kill that never came. */
export const stats = { fired: 0 };

export interface Disk {
  readonly layer: Layer.Layer<Ledger | RemoteLedger, StorageFailed>;
  /** Dies just before the nth storage call from now. */
  killAt(n: number): void;
  kill(): void;
  readonly dead: () => boolean;
  /** How many storage calls were made so far. */
  readonly calls: () => number;
}

export const open = (file: string, grain: Grain = "commit", bytes = defaults.limits.bytes, busy = 0): Disk => {
  const db = new DatabaseSync(file);
  // A process death keeps what the operating system was given. Only a power cut needs a full sync, and no test here has one.
  db.exec("PRAGMA synchronous = OFF");
  // Two copies on one file wait for each other instead of failing at once.
  db.exec(`PRAGMA busy_timeout = ${busy}`);
  let dead = false;
  let armed = Number.POSITIVE_INFINITY;
  let calls = 0;
  const kill = () => {
    if (dead) return;
    dead = true;
    db.close(); // An open transaction is rolled back, as a crash would leave it.
  };
  const call = () => {
    if (dead) throw new Killed("this copy was killed");
    calls += 1;
    armed -= 1;
    if (armed <= 0) {
      stats.fired += 1;
      kill();
      throw new Killed("killed at a storage call");
    }
  };
  const alive = () => {
    if (dead) throw new Killed("this copy was killed");
  };
  const killable: SqliteLedger.NodeSqlite = {
    get isTransaction() {
      return !dead && db.isTransaction;
    },
    prepare: (query) => {
      alive();
      const statement = db.prepare(query);
      return {
        all: (...params) => {
          if (grain === "statement") call();
          else alive();
          return statement.all(...params) as ReadonlyArray<Readonly<Record<string, unknown>>>;
        },
      };
    },
    exec: (query) => {
      if (grain === "statement" || query === "COMMIT") call();
      else alive();
      db.exec(query);
    },
  };
  return {
    layer: SqliteLedger.layer(SqliteLedger.fromNodeSqlite(killable), { limits: { bytes } }, [
      InboxLedger.LiveNameAdmission,
    ]).pipe(Layer.provide(InboxLedger.admission)),
    killAt: (n) => {
      armed = n;
    },
    kill,
    dead: () => dead,
    calls: () => calls,
  };
};
