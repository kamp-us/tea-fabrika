import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";
import { SqlClient } from "effect/sql";
import { Store } from "../../../contenders/service/kernel/index.ts";
import type { Home } from "./model.ts";

/** The one file setup all file runs share: upstream's client with its defaults (WAL). */
export const sqlite = (file: string) => Layer.orDie(SqliteClient.layer({ filename: file }));

/** tx and atom ask for upstream's KeyValueStore. */
export const keyValue = (home: Home): Layer.Layer<KeyValueStore.KeyValueStore> =>
  home.kind === "sqlite"
    ? KeyValueStore.layerSql({ table: "kv" }).pipe(Layer.provide(sqlite(home.file)))
    : Layer.sync(KeyValueStore.KeyValueStore, () =>
        KeyValueStore.makeStringOnly({
          get: (key) => Effect.sync(() => home.bytes.get(key)),
          set: (key, value) => Effect.sync(() => void home.bytes.set(key, value)),
          remove: (key) => Effect.sync(() => void home.bytes.delete(key)),
          clear: Effect.sync(() => home.bytes.clear()),
          size: Effect.sync(() => home.bytes.size),
          keys: Effect.sync(() => [...home.bytes.keys()]),
        }),
      );

/** service ships a memory store and a plain file store. This one puts its two calls on the same SQLite as the others. */
export const serviceStore = (home: Home): Layer.Layer<Store.Store> =>
  home.kind === "memory"
    ? // its own memory layer copies the whole log on each append, so the same two calls on an array that grows
      Layer.sync(Store.Store, () =>
        Store.make({
          append: (log, record) =>
            Effect.sync(() => {
              const lines = home.bytes.get(log) ?? [];
              lines.push(record);
              home.bytes.set(log, lines);
            }),
          read: (log, from) => Effect.sync(() => (home.bytes.get(log) ?? []).slice(from)),
        }),
      )
    : Layer.effect(
        Store.Store,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`CREATE TABLE IF NOT EXISTS log (name TEXT NOT NULL, seq INTEGER NOT NULL, line TEXT NOT NULL, PRIMARY KEY (name, seq))`;
          const fail = Effect.mapError((cause: unknown) => new Store.StoreError({ cause }));
          return Store.make({
            append: (log, record) =>
              sql`INSERT INTO log (name, seq, line) VALUES (${log}, coalesce((SELECT seq FROM log WHERE name = ${log} ORDER BY seq DESC LIMIT 1), -1) + 1, ${record})`.pipe(Effect.asVoid, fail),
            read: (log, from) =>
              sql<{ line: string }>`SELECT line FROM log WHERE name = ${log} AND seq >= ${from} ORDER BY seq`.pipe(
                Effect.map((rows) => rows.map((row) => row.line)),
                fail,
              ),
          });
        }),
      ).pipe(Layer.orDie, Layer.provide(sqlite(home.file)));
