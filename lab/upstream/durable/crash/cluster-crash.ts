// Run by cluster-crash.test.ts in a child process, so that a kill is a real kill.
//   node cluster-crash.ts <db file> <tx|notx> <send|resume>
// send:   sends one persisted Add{n:5}. The handler writes its row, then the whole process exits (code 9).
// resume: opens the same file, sends nothing new, waits, prints the total and how often the handler ran here.
import { NodeCrypto } from "@effect/platform-node";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Schema } from "effect";
import { ClusterSchema, Entity, SingleRunner } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { SqlClient } from "effect/sql";

const [file, txMode, mode] = process.argv.slice(2) as [string, "tx" | "notx", "send" | "resume"];

const Add = Rpc.make("Add", { payload: { id: Schema.String, n: Schema.Int }, success: Schema.Int, primaryKey: ({ id }) => id });
const Get = Rpc.make("Get", { success: Schema.Int });
const Counter = Entity.make("Counter", [Add, Get])
  .annotateRpcs(ClusterSchema.Persisted, true)
  .annotateRpcs(ClusterSchema.WithTransaction, txMode === "tx");

let runs = 0;
const CounterLive = Counter.toLayer(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE IF NOT EXISTS totals (id TEXT PRIMARY KEY, total INTEGER NOT NULL)`.pipe(Effect.orDie);
    const read = sql<{ total: number }>`SELECT total FROM totals WHERE id = 'x'`.pipe(
      Effect.map((rows) => rows[0]?.total ?? 0),
      Effect.orDie,
    );
    return Counter.of({
      Add: ({ payload }) =>
        Effect.gen(function* () {
          runs++;
          yield* sql`INSERT INTO totals (id, total) VALUES ('x', ${payload.n})
                     ON CONFLICT (id) DO UPDATE SET total = total + ${payload.n}`.pipe(Effect.orDie);
          if (mode === "send") process.exit(9); // the kill: after the state write, before the reply is saved
          return yield* read;
        }),
      Get: () => read,
    });
  }),
);

const cluster = CounterLive.pipe(
  Layer.provideMerge(
    SingleRunner.layer({ runnerStorage: "memory", shardingConfig: { entityMessagePollInterval: "200 millis" } }),
  ),
  Layer.provideMerge(SqliteClient.layer({ filename: file })),
  Layer.provide(NodeCrypto.layerDigest),
  Layer.orDie,
);

const program = Effect.gen(function* () {
  const client = (yield* Counter.client)("x");
  if (mode === "send") {
    yield* client.Add({ id: "m1", n: 5 });
    console.log("UNREACHABLE");
    return;
  }
  const started = Date.now();
  yield* Effect.sleep("2 seconds"); // nothing is sent: the stored message must be found by the runner itself
  const total = yield* client.Get();
  console.log(JSON.stringify({ total, runs, waitedMs: Date.now() - started }));
});

Effect.runPromise(program.pipe(Effect.provide(cluster))).then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
