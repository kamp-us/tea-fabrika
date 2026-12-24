/** The journal on any `effect/sql` client: one table, one row per line. One INSERT is one step. */
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { Journal, JournalError } from "./Journal.ts";

const unavailable = (error: { readonly message: string }) => new JournalError({ reason: "unavailable", message: error.message });

export const layer: Layer.Layer<Journal, JournalError, SqlClient.SqlClient> = Layer.effect(
  Journal,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE IF NOT EXISTS journal (process TEXT NOT NULL, seq INTEGER NOT NULL, line TEXT NOT NULL, PRIMARY KEY (process, seq))`.pipe(
      Effect.mapError(unavailable),
    );
    return Journal.of({
      read: (process) =>
        sql<{ readonly line: string }>`SELECT line FROM journal WHERE process = ${process} ORDER BY seq`.pipe(
          Effect.map((rows) => rows.map((row) => row.line)),
          Effect.mapError(unavailable),
        ),
      // The row goes in only when it is the next line, so two copies of one process cannot both write.
      append: (process, seq, line) =>
        sql<{ readonly seq: number }>`INSERT INTO journal (process, seq, line) SELECT ${process}, ${seq}, ${line} WHERE (SELECT COUNT(*) FROM journal WHERE process = ${process}) = ${seq - 1} RETURNING seq`.pipe(
          Effect.mapError(unavailable),
          Effect.flatMap((rows) =>
            rows.length === 1
              ? Effect.void
              : Effect.fail(
                  new JournalError({
                    reason: "conflict",
                    message: `line ${seq} of process "${process}" is not the next line. Another copy of this process is writing.`,
                  }),
                ),
          ),
        ),
    });
  }),
);
