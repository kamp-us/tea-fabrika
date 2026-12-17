/**
 * The SQLite ledger's `Database` over a Durable Object's own storage, as the platform hands it to a class: `run` is the platform's `sql.exec` read to its
 * end, and `transaction` is the platform's `transactionSync`, since the platform refuses `BEGIN` through `exec`. Both answer at once, as `/sqlite` needs. A
 * throw from the platform, or from the body a transaction runs, comes back as the very value thrown, so `/sqlite` tells its own failures from the platform's.
 */
import type * as cf from "@cloudflare/workers-types";

import type { Database } from "../../SqliteLedger.ts";

/**
 * What the Ledger reaches of a Durable Object's storage: `sql.exec` and `transactionSync`, as the platform's `ctx.storage` has them.
 *
 * @category models
 */
export type Storage = Pick<cf.DurableObjectStorage, "transactionSync"> & {
  readonly sql: Pick<cf.SqlStorage, "exec">;
};

/** The database over `storage`. */
export const database = (storage: Storage): Database => ({
  run: (query, params) => storage.sql.exec(query, ...params).toArray(),
  transaction: (body) => storage.transactionSync(body),
});
