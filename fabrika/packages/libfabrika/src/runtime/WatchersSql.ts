/**
 * The `Watchers` layer that keeps view membership in the process's own SQL: one row per registered
 * name in the `process_watchers` table, read and written through the watchers machine.
 */
import { applyCell } from "@demlik/tea";
import { Clock, Effect, Layer, Result, Schema } from "effect";
import * as Arr from "effect/Array";

import type { Sql } from "../Sql.ts";
import type { Update } from "./Entry.ts";
import { Model, Msg, watchers } from "./internal/watchers.ts";
import { WatcherManager } from "./WatcherManager.ts";
import { BadRow, Storage, Watchers, WatchersError } from "./Watchers.ts";

const Saved = Schema.Struct({
  v: Schema.Literal(1),
  build: Schema.String,
  name: Schema.String,
  state: Model,
});

const decode = Schema.decodeUnknownResult(Schema.fromJsonString(Saved));

const encode = Schema.encodeSync(Schema.fromJsonString(Saved));

const stored = <A>(f: () => A) =>
  Effect.try({
    try: f,
    catch: (cause) =>
      Schema.is(WatchersError)(cause)
        ? cause
        : new WatchersError({ reason: new Storage({ cause }) }),
  });

const TABLE =
  "CREATE TABLE IF NOT EXISTS process_watchers (name TEXT PRIMARY KEY, value TEXT NOT NULL)";

/** The saved membership as the machine's Model; the table must exist. */
const load = (sql: Sql, name: string) => {
  const [row] = sql.exec("SELECT value FROM process_watchers WHERE name=?", name);

  if (row === undefined) {
    return watchers.init(null, {})[0];
  }

  const saved = decode(row.value);

  if (Result.isFailure(saved)) {
    throw new WatchersError({ reason: new BadRow({ cause: saved.failure }) });
  }

  if (saved.success.name !== name) {
    throw new WatchersError({ reason: new BadRow({ cause: new Error("watcher key mismatch") }) });
  }

  return watchers.init(saved.success.state, {})[0];
};

/**
 * Layer that provides `Watchers` over a process's own SQL, delivering through `WatcherManager`.
 *
 * **Details**
 *
 * `open` saves the client and then sends it the whole view; `publish` reads the saved clients and
 * sends the patch to each, one after another. A client the manager reports `Gone` has its watch
 * ended; one reported `Unreachable` keeps it. Each membership transaction finishes synchronously
 * before the next delivery starts, so no transaction stays open across a delivery. Each span and
 * saved row reads `descriptor.build` when it is written, so it names the code the process runs then.
 *
 * @category layers
 */
export const layer = (
  sql: Sql,
  descriptor: { readonly name: string; readonly build: string; readonly id?: string },
): Layer.Layer<Watchers, never, WatcherManager> =>
  Layer.effect(
    Watchers,
    Effect.gen(function* () {
      const manager = yield* WatcherManager;
      let ready = false;

      // Made before any transaction: a CREATE inside one that rolls back would leave `ready` true
      // and no table. A call that fails first leaves `ready` false.
      const tables = () => {
        if (!ready) {
          sql.exec(TABLE);
          ready = true;
        }
      };

      // Each membership change reads and writes the row in one transaction.
      const change = (msg: typeof Msg.Type) =>
        stored(() => {
          tables();

          return sql.transaction(() => step(msg));
        });

      const step = (msg: typeof Msg.Type) => {
        const before = load(sql, descriptor.name);
        const [next] = applyCell(watchers, before, msg);
        sql.exec(
          "INSERT INTO process_watchers (name,value) VALUES (?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
          descriptor.name,
          encode({ v: 1, build: descriptor.build, name: descriptor.name, state: next }),
        );
        const held = new Set(next._tag === "empty" ? [] : Arr.map(next.clients, (c) => c.client));

        return before._tag === "watching"
          ? Arr.map(
              Arr.filter(before.clients, (c) => !held.has(c.client)),
              (c) => c.client,
            )
          : [];
      };

      // Read at each call: `build` is the code the process runs now, which a swap or an open moves.
      const attributes = () => ({
        name: descriptor.name,
        build: descriptor.build,
        process: descriptor.id ?? descriptor.name,
      });

      const end = Effect.fn("watchers.end")(function* (client: string, position: number) {
        const at = yield* Clock.currentTimeMillis;
        yield* change(Msg.cases.end.make({ client }));
        yield* Effect.annotateCurrentSpan({
          ...attributes(),
          client,
          position,
          at,
          reason: "gone",
        });
      });

      const deliver = Effect.fnUntraced(function* (client: string, update: Update) {
        return yield* manager.publish(client, update).pipe(
          Effect.as("sent" as const),
          Effect.unwrapReason("WatcherManagerError"),
          Effect.catchTags({
            Gone: () => Effect.succeed("gone" as const),
            Unreachable: () => Effect.succeed("unknown" as const),
          }),
        );
      });

      return {
        open: Effect.fn("watchers.open")(function* (
          client: string,
          whole: Extract<Update, { type: "whole" }>,
        ) {
          const at = yield* Clock.currentTimeMillis;

          const evicted = yield* change(
            Msg.cases.open.make({ watch: { client, at, position: whole.rev } }),
          );

          const outcome = yield* deliver(client, whole);
          yield* Effect.annotateCurrentSpan({
            ...attributes(),
            client,
            position: whole.rev,
            at,
            evicted: evicted.length,
            "evicted.clients": evicted,
            outcome,
          });

          if (outcome === "gone") {
            yield* end(client, whole.rev);
          }
        }),
        publish: Effect.fn("watchers.publish")(function* (patch: Update) {
          // One read changes no row, so it takes no transaction.
          const state = yield* stored(() => {
            tables();

            return load(sql, descriptor.name);
          });
          const clients = state._tag === "empty" ? [] : state.clients;
          let failures = 0;
          let sent = 0;
          let gone = 0;

          for (const watch of clients) {
            const outcome = yield* deliver(watch.client, patch);

            if (outcome === "gone") {
              yield* end(watch.client, patch.rev);
              gone++;
            } else if (outcome === "unknown") {
              failures++;
            } else {
              sent++;
            }
          }

          yield* Effect.annotateCurrentSpan({
            ...attributes(),
            position: patch.rev,
            fanout: clients.length,
            sent,
            gone,
            failures,
          });
        }),
      };
    }),
  );
