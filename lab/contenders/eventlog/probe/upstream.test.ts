// What effect/eventlog 4.2.2 gives a server-side fold, found by running it.
import { it } from "@effect/vitest";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Redacted, Schema } from "effect";
import * as EventGroup from "effect/eventlog/EventGroup";
import * as EventJournal from "effect/eventlog/EventJournal";
import * as EventLog from "effect/eventlog/EventLog";
import * as SqlEventJournal from "effect/eventlog/SqlEventJournal";
import { SqlClient } from "effect/sql";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";

const Group = EventGroup.empty
  .add({
    tag: "saved",
    primaryKey: (p) => p.id,
    payload: Schema.Struct({ id: Schema.String, text: Schema.String }),
  })
  .add({
    tag: "poison",
    primaryKey: () => "x",
    payload: Schema.Struct({}),
    error: Schema.String,
  });
const schema = EventLog.schema(Group);

// The log wants an identity (a key pair) even with no remote and no encryption. A fixed one will do.
const identity = Layer.succeed(
  EventLog.Identity,
  EventLog.Identity.of({
    publicKey: "lab",
    privateKey: Redacted.make(new Uint8Array(32)),
  }),
);

const fresh = () =>
  join(mkdtempSync(join(tmpdir(), "eventlog-probe-")), "db.sqlite");

/** One "process life": open the file, build the log, run, close. `memory` is this life's in-memory state. */
const life = <A, E>(
  filename: string,
  options: { readonly replay: boolean },
  body: (
    memory: Array<string>,
  ) => Effect.Effect<A, E, EventLog.EventLog | SqlClient.SqlClient>,
) => {
  const memory: Array<string> = [];
  const handlers = EventLog.group(Group, (h) =>
    h
      .handle("saved", ({ payload }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          memory.push(payload.id); // "state is a fold": the handler is the fold step, done as a side effect
          yield* sql`INSERT INTO notes (id, text) VALUES (${payload.id}, ${payload.text})`.pipe(
            Effect.orDie,
          );
        }),
      )
      .handle("poison", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT INTO notes (id, text) VALUES ('poison', 'half done')`.pipe(
            Effect.orDie,
          );
          return yield* Effect.fail("no");
        }),
      ),
  );
  const sqlite = SqliteClient.layer({ filename });
  const table = Layer.effectDiscard(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE IF NOT EXISTS notes (id TEXT, text TEXT)`;
    }),
  );
  const layer = EventLog.layer(schema, handlers, options).pipe(
    Layer.provide(SqlEventJournal.layer()),
    Layer.provide(identity),
    Layer.provide(table),
    Layer.provideMerge(sqlite),
  );
  return Effect.scoped(
    Effect.provide(
      Effect.map(body(memory), (a) => [a, memory] as const),
      layer,
    ),
  );
};

const rows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return (yield* sql<{ id: string }>`SELECT id FROM notes ORDER BY rowid`).map(
    (r) => r.id,
  );
});

it.effect(
  "upstream: the journal entry and the handler's SQL write are one transaction",
  () =>
    Effect.gen(function* () {
      const file = fresh();
      yield* life(file, { replay: false }, () =>
        Effect.gen(function* () {
          const log = yield* EventLog.EventLog;
          yield* log.write({
            schema,
            event: "saved",
            payload: { id: "n1", text: "tea" },
          });
          const error = yield* Effect.flip(
            log.write({ schema, event: "poison", payload: {} }),
          );
          expect(error).toBe("no");
          expect(yield* rows).toEqual(["n1"]); // the half-done row is gone
          expect((yield* log.entries).length).toBe(1); // and so is the poison entry
        }),
      );
    }),
);

it.effect(
  "upstream: after a restart the handler's SQL state is there, the in-memory state is not, and replay doubles the SQL state",
  () =>
    Effect.gen(function* () {
      const file = fresh();
      yield* life(file, { replay: false }, () =>
        Effect.gen(function* () {
          const log = yield* EventLog.EventLog;
          yield* log.writeMany({
            schema,
            events: [
              { event: "saved", payload: { id: "n1", text: "tea" } },
              { event: "saved", payload: { id: "n2", text: "mate" } },
            ],
          });
        }),
      );
      // Restart without replay: the log does not fold itself. Memory is empty, the SQL table is whatever handlers left.
      const [, memory2] = yield* life(file, { replay: false }, () =>
        Effect.gen(function* () {
          expect(yield* rows).toEqual(["n1", "n2"]);
          expect((yield* (yield* EventLog.EventLog).entries).length).toBe(2);
        }),
      );
      expect(memory2).toEqual([]);
      // Restart with replay: every handler runs again. Memory is rebuilt (this is the fold)...
      const [, memory3] = yield* life(file, { replay: true }, () =>
        Effect.gen(function* () {
          // ...and the durable table got every row a second time: a handler must be idempotent or write to memory only.
          expect(yield* rows).toEqual(["n1", "n2", "n1", "n2"]);
        }),
      );
      expect(memory3).toEqual(["n1", "n2"]);
    }),
);

it.effect(
  "upstream: an event is written by the caller, not decided under a lock. Two deciders race",
  () =>
    Effect.gen(function* () {
      const file = fresh();
      const [ids] = yield* life(file, { replay: false }, (memory) =>
        Effect.gen(function* () {
          const log = yield* EventLog.EventLog;
          // "Decide from the current state": pick the next id from what the fold holds, then write.
          const save = Effect.gen(function* () {
            const id = `n${memory.length + 1}`;
            yield* Effect.yieldNow;
            yield* log.write({
              schema,
              event: "saved",
              payload: { id, text: "x" },
            });
            return id;
          });
          return yield* Effect.all([save, save, save], {
            concurrency: "unbounded",
          });
        }),
      );
      // All three read the same state: three notes with one id. The log has no step, only writes.
      expect(ids).toEqual(["n1", "n1", "n1"]);
    }),
);

it.effect(
  "upstream: an entry is {id: UUID v7 bytes, event, primaryKey, payload: MessagePack bytes}, with no step and no input id",
  () =>
    Effect.gen(function* () {
      const file = fresh();
      yield* life(file, { replay: false }, () =>
        Effect.gen(function* () {
          const log = yield* EventLog.EventLog;
          yield* log.write({
            schema,
            event: "saved",
            payload: { id: "n1", text: "tea" },
          });
          const [entry] = yield* log.entries;
          expect(Object.keys(entry!).sort()).toEqual([
            "event",
            "id",
            "payload",
            "primaryKey",
          ]);
          expect(entry!.payload).toBeInstanceOf(Uint8Array);
          expect(entry!.id.length).toBe(16);
          const sql = yield* SqlClient.SqlClient;
          const tables = (yield* sql<{
            name: string;
          }>`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).map(
            (t) => t.name,
          );
          // Five tables for one local log: the rest serve sync with remotes.
          expect(
            tables.filter((t) => t !== "notes").length,
          ).toBeGreaterThanOrEqual(3);
          process.stderr.write(
            `SqlEventJournal tables: ${tables.join(", ")}\n`,
          );
        }),
      );
    }),
);
