/** A `Store` on any `effect/sql` client: one row for each record, one row for each journal's snapshot. */
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { Store, StoreError } from "../state/Store.ts";

const failed = (cause: { readonly message: string }) => new StoreError({ message: cause.message, cause });

export const layer: Layer.Layer<Store, StoreError, SqlClient.SqlClient> = Layer.effect(
  Store,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE IF NOT EXISTS kalfa_record (journal TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT, text TEXT NOT NULL, PRIMARY KEY (journal, seq)) WITHOUT ROWID`;
    yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS kalfa_record_id ON kalfa_record (journal, id) WHERE id IS NOT NULL`;
    yield* sql`CREATE TABLE IF NOT EXISTS kalfa_snapshot (journal TEXT PRIMARY KEY, seq INTEGER NOT NULL, text TEXT NOT NULL)`;
    const texts = Effect.map((rows: ReadonlyArray<{ readonly text: string }>) => rows.map((row) => row.text));
    return Store.of({
      // One statement, so one transaction. A place or an id that is taken inserts no row, and so returns none.
      append: (journal, { seq, id, text }) =>
        sql`INSERT INTO kalfa_record (journal, seq, id, text) VALUES (${journal}, ${seq}, ${id ?? null}, ${text}) ON CONFLICT DO NOTHING RETURNING seq`.pipe(
          Effect.map((rows) => rows.length === 1),
          Effect.mapError(failed),
        ),
      read: (journal, after, limit) =>
        sql<{ text: string }>`SELECT text FROM kalfa_record WHERE journal = ${journal} AND seq > ${after} ORDER BY seq LIMIT ${limit}`.pipe(
          texts,
          Effect.mapError(failed),
        ),
      find: (journal, id) =>
        sql<{ text: string }>`SELECT text FROM kalfa_record WHERE journal = ${journal} AND id = ${id}`.pipe(
          texts,
          Effect.map((found) => found[0]),
          Effect.mapError(failed),
        ),
      loadSnapshot: (journal) =>
        sql<{ text: string }>`SELECT text FROM kalfa_snapshot WHERE journal = ${journal}`.pipe(
          texts,
          Effect.map((found) => found[0]),
          Effect.mapError(failed),
        ),
      saveSnapshot: (journal, seq, text) =>
        sql`INSERT INTO kalfa_snapshot (journal, seq, text) VALUES (${journal}, ${seq}, ${text}) ON CONFLICT (journal) DO UPDATE SET seq = excluded.seq, text = excluded.text WHERE excluded.seq > kalfa_snapshot.seq`.pipe(
          Effect.asVoid,
          Effect.mapError(failed),
        ),
    });
  }).pipe(Effect.catchTag("SqlError", (error) => Effect.fail(failed(error)))),
);
