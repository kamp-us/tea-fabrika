// Probe: messaging between long-lived things and durable time, on one process with a SQLite file.
// 1. A send made inside a WithTransaction handler is part of the step: it is dropped when the step fails.
// 2. A message with DeliverAt is a durable timer: it is stored, survives a restart and is delivered late, never early.
import { NodeCrypto } from "@effect/platform-node";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { DateTime, Effect, Layer, PrimaryKey, Schema } from "effect";
import { ClusterSchema, DeliverAt, Entity, SingleRunner } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { SqlClient } from "effect/sql";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";

const file = () => join(mkdtempSync(join(tmpdir(), "durable-msg-")), "db.sqlite");

const Note = Rpc.make("Note", { payload: { id: Schema.String, text: Schema.String }, primaryKey: ({ id }) => id });
const Notes = Rpc.make("Notes", { success: Schema.Array(Schema.String) });
const Inbox = Entity.make("Inbox", [Note, Notes]).annotateRpcs(ClusterSchema.Persisted, true);

const Forward = Rpc.make("Forward", {
  payload: { id: Schema.String, text: Schema.String, fail: Schema.Boolean },
  error: Schema.String,
  primaryKey: ({ id }) => id,
});
const Sender = Entity.make("Sender", [Forward])
  .annotateRpcs(ClusterSchema.Persisted, true)
  .annotateRpcs(ClusterSchema.WithTransaction, true);

// A timer message: the payload itself says when it is due.
class Wake extends Schema.Class<Wake>("Wake")({ id: Schema.String, at: Schema.DateTimeUtc }) {
  [PrimaryKey.symbol]() {
    return this.id;
  }
  [DeliverAt.symbol]() {
    return this.at;
  }
}
const WakeRpc = Rpc.make("Wake", { payload: Wake });
const Fired = Rpc.make("Fired", { success: Schema.Array(Schema.String) });
const Sleeper = Entity.make("Sleeper", [WakeRpc, Fired]).annotateRpcs(ClusterSchema.Persisted, true);

const table = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS lines (owner TEXT NOT NULL, line TEXT NOT NULL)`.pipe(Effect.orDie);
  const { entityType, entityId } = yield* Entity.CurrentAddress;
  const owner = `${entityType}/${entityId}`;
  return {
    add: (line: string) => sql`INSERT INTO lines (owner, line) VALUES (${owner}, ${line})`.pipe(Effect.orDie),
    all: sql<{ line: string }>`SELECT line FROM lines WHERE owner = ${owner} ORDER BY rowid`.pipe(
      Effect.map((rows) => rows.map((row) => row.line)),
      Effect.orDie,
    ),
  };
});

const InboxLive = Inbox.toLayer(
  Effect.gen(function* () {
    const lines = yield* table;
    return Inbox.of({ Note: ({ payload }) => Effect.asVoid(lines.add(payload.text)), Notes: () => lines.all });
  }),
);
const SenderLive = Sender.toLayer(
  Effect.gen(function* () {
    const inbox = yield* Inbox.client;
    return Sender.of({
      Forward: ({ payload }) =>
        Effect.gen(function* () {
          // discard: the send is saved and acknowledged, this handler does not wait for the other entity
          yield* inbox("b").Note({ id: `from-${payload.id}`, text: payload.text }, { discard: true }).pipe(Effect.orDie);
          if (payload.fail) return yield* Effect.fail("refused");
        }),
    });
  }),
);
const SleeperLive = Sleeper.toLayer(
  Effect.gen(function* () {
    const lines = yield* table;
    return Sleeper.of({ Wake: ({ payload }) => Effect.asVoid(lines.add(payload.id)), Fired: () => lines.all });
  }),
);

const cluster = (filename: string) =>
  Layer.mergeAll(InboxLive, SenderLive, SleeperLive).pipe(
    Layer.provideMerge(
      SingleRunner.layer({ runnerStorage: "memory", shardingConfig: { entityMessagePollInterval: "100 millis" } }),
    ),
    Layer.provideMerge(SqliteClient.layer({ filename })),
    Layer.provide(NodeCrypto.layerDigest),
    Layer.orDie,
  );

it.live("cluster: a send inside a WithTransaction step is kept with the step and dropped with it", () =>
  Effect.gen(function* () {
    const sender = (yield* Sender.client)("a");
    const inbox = (yield* Inbox.client)("b");
    yield* sender.Forward({ id: "1", text: "kept", fail: false });
    const exit = yield* Effect.exit(sender.Forward({ id: "2", text: "dropped", fail: true }));
    expect(exit._tag).toBe("Failure");
    yield* Effect.sleep("500 millis");
    expect(yield* inbox.Notes()).toEqual(["kept"]);
  }).pipe(Effect.provide(cluster(file()))),
);

it.live("cluster: a DeliverAt message is a durable timer that survives a restart", () => {
  const filename = file();
  const first = Effect.gen(function* () {
    const sleeper = (yield* Sleeper.client)("s");
    const at = DateTime.add(yield* DateTime.now, { milliseconds: 1200 });
    yield* sleeper.Wake(new Wake({ id: "t1", at }), { discard: true });
    yield* Effect.sleep("300 millis");
    expect(yield* sleeper.Fired()).toEqual([]); // not early
  }).pipe(Effect.provide(cluster(filename)));
  const second = Effect.gen(function* () {
    const sleeper = (yield* Sleeper.client)("s");
    const started = Date.now();
    let fired: ReadonlyArray<string> = [];
    while (fired.length === 0 && Date.now() - started < 5000) {
      yield* Effect.sleep("100 millis");
      fired = yield* sleeper.Fired();
    }
    console.log("timer fired after restart in ms:", Date.now() - started);
    expect(fired).toEqual(["t1"]);
  }).pipe(Effect.provide(cluster(filename)));
  return Effect.andThen(first, second);
});
