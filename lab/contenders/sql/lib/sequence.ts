// Sequence: ids that are never reused. Written against the kernel's public face only.
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { type Library, type Migrations, Step } from "../kernel.ts";

// One table for every sequence of the process. A row per name, so two sequences never share a counter.
const migrations: Migrations = {
  "0001_sequence": SqlClient.SqlClient.use((sql) => sql`CREATE TABLE sequence (name TEXT PRIMARY KEY, last INTEGER NOT NULL)`),
};

export interface Sequence extends Library {
  /** The next id. It needs a step, so it commits or rolls back with the step that took it. */
  readonly next: Effect.Effect<number, import("effect/sql").SqlError.SqlError, SqlClient.SqlClient | Step>;
}

export const make = (name: string): Sequence => ({
  name: "sequence",
  migrations,
  next: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* Step;
    const rows = yield* sql<{ last: number }>`
      INSERT INTO sequence (name, last) VALUES (${name}, 1)
      ON CONFLICT (name) DO UPDATE SET last = last + 1 RETURNING last`;
    return rows[0]!.last;
  }),
});
