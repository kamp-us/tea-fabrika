// Probe: effect/cluster on one process, SQLite file, no network.
import { NodeCrypto } from "@effect/platform-node";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { Effect, Layer, Ref, Schema } from "effect";
import { ClusterSchema, Entity, SingleRunner, TestRunner } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { SqlClient } from "effect/sql";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";

const Add = Rpc.make("Add", {
  payload: { id: Schema.String, n: Schema.Int },
  success: Schema.Int,
  primaryKey: ({ id }) => id,
});
const Boom = Rpc.make("Boom", {
  payload: { id: Schema.String },
  error: Schema.String,
  primaryKey: ({ id }) => id,
});
const Get = Rpc.make("Get", { success: Schema.Int });

const Counter = Entity.make("Counter", [Add, Boom, Get])
  .annotateRpcs(ClusterSchema.Persisted, true)
  .annotateRpcs(ClusterSchema.WithTransaction, true);

let handlerRuns = 0;
let builds = 0;

// The handler keeps its durable state itself, in a table of the same SqlClient. Nothing in Entity does this for it.
const CounterLive = Counter.toLayer(
  Effect.gen(function* () {
    builds++;
    const sql = yield* SqlClient.SqlClient;
    const address = yield* Entity.CurrentAddress;
    const key = address.entityId;
    yield* sql`CREATE TABLE IF NOT EXISTS totals (id TEXT PRIMARY KEY, total INTEGER NOT NULL)`.pipe(Effect.orDie);
    const memory = yield* Ref.make(0); // in-memory state, lost on restart
    const read = sql<{ total: number }>`SELECT total FROM totals WHERE id = ${key}`.pipe(
      Effect.map((rows) => rows[0]?.total ?? 0),
      Effect.orDie,
    );
    return Counter.of({
      Add: ({ payload }) =>
        Effect.gen(function* () {
          handlerRuns++;
          yield* Ref.update(memory, (n) => n + payload.n);
          yield* sql`INSERT INTO totals (id, total) VALUES (${key}, ${payload.n})
                     ON CONFLICT (id) DO UPDATE SET total = total + ${payload.n}`.pipe(Effect.orDie);
          return yield* read;
        }),
      Boom: () =>
        Effect.gen(function* () {
          yield* sql`INSERT INTO totals (id, total) VALUES (${key}, 1000)
                     ON CONFLICT (id) DO UPDATE SET total = total + 1000`.pipe(Effect.orDie);
          return yield* Effect.fail("boom");
        }),
      Get: () => read,
    });
  }),
  { maxIdleTime: "1 minute" },
);

const cluster = (filename: string) =>
  CounterLive.pipe(
    Layer.provideMerge(SingleRunner.layer({ runnerStorage: "memory" })),
    Layer.provideMerge(SqliteClient.layer({ filename })),
    Layer.provide(NodeCrypto.layerDigest),
    Layer.orDie,
  );

const tmp = () => join(mkdtempSync(join(tmpdir(), "durable-cluster-")), "db.sqlite");

it.live("cluster: SingleRunner runs entities in one process on a SQLite file, no network", () => {
  const file = tmp();
  return Effect.gen(function* () {
    const client = (yield* Counter.client)("a");
    expect(yield* client.Add({ id: "m1", n: 2 })).toBe(2);
    expect(yield* client.Add({ id: "m2", n: 3 })).toBe(5);
    expect(yield* client.Get()).toBe(5);
    const sql = yield* SqlClient.SqlClient;
    const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`;
    console.log("cluster tables:", tables.map((t) => t.name).join(", "));
  }).pipe(Effect.provide(cluster(file)));
});

it.live("cluster: the same primary key twice runs the handler once and returns the stored reply", () => {
  const file = tmp();
  return Effect.gen(function* () {
    handlerRuns = 0;
    const client = (yield* Counter.client)("b");
    expect(yield* client.Add({ id: "same", n: 2 })).toBe(2);
    expect(yield* client.Add({ id: "same", n: 2 })).toBe(2);
    expect(handlerRuns).toBe(1);
    expect(yield* client.Get()).toBe(2);
  }).pipe(Effect.provide(cluster(file)));
});

it.live("cluster: WithTransaction rolls the handler's own SQL writes back when the handler fails", () => {
  const file = tmp();
  return Effect.gen(function* () {
    const client = (yield* Counter.client)("c");
    yield* client.Add({ id: "m1", n: 1 });
    const exit = yield* Effect.exit(client.Boom({ id: "m2" }));
    expect(exit._tag).toBe("Failure");
    expect(yield* client.Get()).toBe(1); // the +1000 is gone
    // the failure reply is stored: asking again with the same key does not run the handler again
    const again = yield* Effect.exit(client.Boom({ id: "m2" }));
    expect(again._tag).toBe("Failure");
    expect(yield* client.Get()).toBe(1);
  }).pipe(Effect.provide(cluster(file)));
});

it.live("cluster: restart. SQL state and stored replies survive, entity memory does not", () => {
  const file = tmp();
  const first = Effect.gen(function* () {
    const client = (yield* Counter.client)("d");
    expect(yield* client.Add({ id: "m1", n: 7 })).toBe(7);
  }).pipe(Effect.provide(cluster(file)));
  const second = Effect.gen(function* () {
    handlerRuns = 0;
    const client = (yield* Counter.client)("d");
    expect(yield* client.Get()).toBe(7); // found again by entity type + id
    expect(yield* client.Add({ id: "m1", n: 7 })).toBe(7); // the old reply, from storage
    expect(handlerRuns).toBe(0);
  }).pipe(Effect.provide(cluster(file)));
  return Effect.gen(function* () {
    builds = 0;
    yield* first;
    yield* second;
    expect(builds).toBe(2); // the handler closure (and its Ref) was built again
  });
});

it.live("cluster: TestRunner runs without SQL at all, but then nothing is on disk", () =>
  Effect.gen(function* () {
    const Plain = Entity.make("Plain", [Rpc.make("Ping", { success: Schema.String })]).annotateRpcs(
      ClusterSchema.Persisted,
      true,
    );
    const live = Plain.toLayer(Plain.of({ Ping: () => Effect.succeed("pong") }));
    const out = yield* Effect.gen(function* () {
      return yield* (yield* Plain.client)("x").Ping();
    }).pipe(Effect.provide(live.pipe(Layer.provideMerge(TestRunner.layer))));
    expect(out).toBe("pong");
  }),
);
