// Run by kalfa-fit.test.ts in a child process, so that a kill is a real kill.
//   node entity-outside.ts <db file> <log file> <plain|activity> <send|resume>
// The entity handler does "outside work" (appends a line to the log file), then the process is killed before the
// reply is saved. plain: the handler does the work itself. activity: the work is an Activity of a small workflow,
// named by the message's key, so its result is stored on its own.
import { NodeCrypto } from "@effect/platform-node";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Schema } from "effect";
import { ClusterSchema, ClusterWorkflowEngine, Entity, SingleRunner } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { Activity, Workflow } from "effect/workflow";
import { appendFileSync, readFileSync } from "node:fs";

const [file, log, how, mode] = process.argv.slice(2) as [string, string, "plain" | "activity", "send" | "resume"];

const outside = (key: string) => Effect.sync(() => (appendFileSync(log, `${key}\n`), `answer:${key}`));

const Ask = Workflow.make("Ask", { payload: { key: Schema.String }, success: Schema.String, idempotencyKey: ({ key }) => key });
const AskLive = Ask.toLayer(({ key }) => Activity.make({ name: "outside", success: Schema.String, execute: outside(key) }));

const Do = Rpc.make("Do", { payload: { id: Schema.String }, success: Schema.String, primaryKey: ({ id }) => id });
const Worker = Entity.make("Worker", [Do]).annotateRpcs(ClusterSchema.Persisted, true);

const WorkerLive = Worker.toLayer(
  Effect.gen(function* () {
    const context = yield* Effect.context<never>();
    return Worker.of({
      Do: ({ payload }) =>
        Effect.gen(function* () {
          const answer = how === "plain" ? yield* outside(payload.id) : yield* Ask.execute({ key: payload.id });
          if (mode === "send") process.exit(9); // the kill: after the outside work, before the reply is saved
          return answer;
        }).pipe(Effect.provide(context)),
    });
  }),
);

const cluster = Layer.mergeAll(WorkerLive, AskLive).pipe(
  Layer.provideMerge(ClusterWorkflowEngine.layer),
  Layer.provideMerge(
    SingleRunner.layer({ runnerStorage: "memory", shardingConfig: { entityMessagePollInterval: "200 millis" } }),
  ),
  Layer.provideMerge(SqliteClient.layer({ filename: file })),
  Layer.provide(NodeCrypto.layerDigest),
  Layer.orDie,
);

const program = Effect.gen(function* () {
  const client = (yield* Worker.client)("w");
  // The same call with the same key in both runs: the second run gets the reply of the replayed message.
  const answer = yield* client.Do({ id: "m1" });
  console.log(JSON.stringify({ answer, outsideCalls: readFileSync(log, "utf8").trim().split("\n").length }));
});

Effect.runPromise(program.pipe(Effect.provide(cluster))).then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
