/**
 * The builder's `Journal` on upstream's `EventJournal` alone, with the builder's kernel unchanged.
 *
 * One commit is one upstream entry: `event` "commit", `primaryKey` the process and position, `payload` the line.
 *
 * `positions` keeps what upstream has no word for: the place of an entry in one process's log. Its primary key refuses
 * a stale writer. `writeMany` runs its `effect` inside the SQL transaction that commits the entry, so the place and the
 * entry land together or not at all. Reading a range is `positions` for the ids, then upstream's `entriesById`.
 */
import { Effect, Layer } from "effect";
import * as EventJournal from "effect/eventlog/EventJournal";
import * as SqlEventJournal from "effect/eventlog/SqlEventJournal";
import { SqlClient } from "effect/sql";

import { Journal, Stale } from "../../../contenders/eventlog/kernel.ts";

const text = { encode: (line: string) => new TextEncoder().encode(line), decode: (bytes: Uint8Array) => new TextDecoder().decode(bytes) };

export const layerEventJournal: Layer.Layer<Journal, never, SqlClient.SqlClient> = Layer.effect(
  Journal,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const upstream = yield* EventJournal.EventJournal;
    yield* sql`CREATE TABLE IF NOT EXISTS positions (process TEXT NOT NULL, seq INTEGER NOT NULL, entry_id BLOB NOT NULL, PRIMARY KEY (process, seq))`.pipe(
      Effect.orDie,
    );
    return Journal.of({
      read: (process, from) =>
        sql<{ entry_id: EventJournal.EntryId }>`SELECT entry_id FROM positions WHERE process = ${process} AND seq >= ${from} ORDER BY seq`.pipe(
          Effect.flatMap((rows) => upstream.entriesById(rows.map((row) => row.entry_id))),
          Effect.map((entries) => entries.map((entry) => text.decode(entry!.payload))),
          Effect.orDie,
        ),
      append: (process, at, line) =>
        upstream
          .write({
            event: "commit",
            primaryKey: `${process}#${at}`,
            payload: text.encode(line),
            effect: (entry) =>
              sql`INSERT INTO positions (process, seq, entry_id) VALUES (${process}, ${at}, ${entry.id})`.pipe(
                Effect.mapError(() => new Stale({ process, at })),
              ),
          })
          .pipe(Effect.asVoid, Effect.catchTag("EventJournalError", Effect.die)),
    });
  }),
).pipe(Layer.provide(Layer.orDie(SqlEventJournal.layer())));

/**
 * The same with no table of our own, on ANY `EventJournal` (memory, IndexedDB, SQL). One journal holds one process.
 * The position is the count of entries, checked and written under upstream's own `withLock`. That lock is one per
 * service value, so this guards against a second writer in the same program and not in another one.
 */
export const makeOverAny = (upstream: EventJournal.EventJournal["Service"], storeId: Parameters<typeof upstream.withLock>[0]): Journal["Service"] =>
  Journal.of({
    read: (_, from) => Effect.orDie(Effect.map(upstream.entries, (all) => all.slice(from).map((e) => text.decode(e.payload)))),
    append: (process, at, line) =>
      Effect.gen(function* () {
        if ((yield* upstream.entries).length !== at) return yield* new Stale({ process, at });
        yield* upstream.write({ event: "commit", primaryKey: String(at), payload: text.encode(line), effect: () => Effect.void });
      }).pipe(upstream.withLock(storeId), Effect.catchTag("EventJournalError", Effect.die)),
  });
