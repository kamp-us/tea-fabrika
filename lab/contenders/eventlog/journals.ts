// Three places a log can live. The kernel sees only `Journal`.
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { Journal, Stale } from "./kernel.ts";

/** A stand-in for a disk: it outlives every process in a test. It can be told to die at a chosen storage call. */
export interface Disk {
  readonly lines: Map<string, Array<string>>;
  /** Storage calls so far (reads and appends). */
  calls: number;
  /** Die at this call number. `before` loses the write, `after` keeps it and loses the answer. */
  crash?:
    { readonly at: number; readonly when: "before" | "after" } | undefined;
}
export const disk = (): Disk => ({ lines: new Map(), calls: 0 });

export const layerDisk = (d: Disk): Layer.Layer<Journal> =>
  Layer.succeed(
    Journal,
    Journal.of({
      read: (process, from) =>
        Effect.suspend(() => {
          if (d.crash?.at === ++d.calls) return Effect.die("crash");
          return Effect.succeed((d.lines.get(process) ?? []).slice(from));
        }),
      append: (process, at, line) =>
        Effect.suspend(() => {
          const call = ++d.calls;
          if (d.crash?.at === call && d.crash.when === "before")
            return Effect.die("crash");
          const lines = d.lines.get(process) ?? [];
          if (lines.length !== at)
            return Effect.fail(new Stale({ process, at }));
          lines.push(line);
          d.lines.set(process, lines);
          if (d.crash?.at === call && d.crash.when === "after")
            return Effect.die("crash");
          return Effect.void;
        }),
    }),
  );

/** The durable one: a table in SQLite (or any `effect/sql` client). The primary key is what refuses a stale writer. */
export const layerSql: Layer.Layer<Journal, never, SqlClient.SqlClient> =
  Layer.effect(
    Journal,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE IF NOT EXISTS journal (process TEXT NOT NULL, seq INTEGER NOT NULL, line TEXT NOT NULL, PRIMARY KEY (process, seq))`.pipe(
        Effect.orDie,
      );
      return Journal.of({
        read: (process, from) =>
          sql<{
            line: string;
          }>`SELECT line FROM journal WHERE process = ${process} AND seq >= ${from} ORDER BY seq`.pipe(
            Effect.map((rows) => rows.map((row) => row.line)),
            Effect.orDie,
          ),
        append: (process, at, line) =>
          sql`INSERT INTO journal (process, seq, line) VALUES (${process}, ${at}, ${line})`.pipe(
            Effect.asVoid,
            Effect.mapError(() => new Stale({ process, at })),
          ),
      });
    }),
  );
