// Probe: effect/workflow. The memory engine, then ClusterWorkflowEngine on one process with a SQLite file,
// with a restart between "the workflow parks on a durable wait" and "the wait is answered".
import { NodeCrypto } from "@effect/platform-node";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { Effect, Layer, Option, Schema } from "effect";
import { ClusterWorkflowEngine, SingleRunner } from "effect/cluster";
import { Activity, DurableClock, DurableDeferred, Workflow, WorkflowEngine } from "effect/workflow";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";

// A named, typed protocol: tag, payload schema, success schema, and the key that names one run.
const Order = Workflow.make("Order", {
  payload: { id: Schema.String, amount: Schema.Int },
  success: Schema.String,
  idempotencyKey: ({ id }) => id,
});
// A named wait point that something outside answers later.
const Approval = DurableDeferred.make("approval", { success: Schema.String });

const counts = { body: 0, charge: 0, ship: 0 };
const reset = () => Object.assign(counts, { body: 0, charge: 0, ship: 0 });

const OrderLive = Order.toLayer(
  Effect.fnUntraced(function* (payload, executionId) {
    counts.body++;
    // An activity is the unit that is saved: its result is stored under (execution id, name, attempt).
    const receipt = yield* Activity.make({
      name: "charge",
      success: Schema.String,
      execute: Effect.sync(() => {
        counts.charge++;
        return `paid:${payload.amount}`;
      }),
    });
    const by = yield* DurableDeferred.await(Approval); // parks the run here until answered
    yield* DurableClock.sleep({ name: "cool-off", duration: "50 millis" }); // short sleeps run in memory
    yield* Activity.make({ name: "ship", execute: Effect.sync(() => void counts.ship++) });
    return `${executionId.length}:${receipt}:${by}`;
  }),
);

it.live("workflow, memory engine: a parked run replays its body but not its finished activity", () =>
  Effect.gen(function* () {
    reset();
    const executionId = yield* Order.execute({ id: "o-1", amount: 3 }, { discard: true });
    yield* Effect.sleep("50 millis");
    const parked = yield* Order.poll(executionId);
    expect(Option.getOrThrow(parked)._tag).toBe("Suspended");
    expect(counts).toEqual({ body: 1, charge: 1, ship: 0 });

    const token = DurableDeferred.tokenFromExecutionId(Approval, { workflow: Order, executionId });
    yield* DurableDeferred.succeed(Approval, { token, value: "ada" });
    // Same payload, same idempotency key: this joins the same run, it does not start a second one.
    const out = yield* Order.execute({ id: "o-1", amount: 3 });
    expect(out).toBe("32:paid:3:ada");
    expect(counts.charge).toBe(1); // the charge happened once
    expect(counts.ship).toBe(1);
    expect(counts.body).toBeGreaterThan(1); // the body ran again from the top (replay)
  }).pipe(Effect.provide(OrderLive.pipe(Layer.provideMerge(WorkflowEngine.layerMemory)))),
);

const clusterEngine = (filename: string) =>
  OrderLive.pipe(
    Layer.provideMerge(ClusterWorkflowEngine.layer),
    Layer.provideMerge(
      SingleRunner.layer({ runnerStorage: "memory", shardingConfig: { entityMessagePollInterval: "100 millis" } }),
    ),
    Layer.provideMerge(SqliteClient.layer({ filename })),
    Layer.provide(NodeCrypto.layerDigest),
    Layer.orDie,
  );

it.live("workflow, cluster engine on a SQLite file: restart while parked, then answer. The charge is not repeated", () => {
  const file = join(mkdtempSync(join(tmpdir(), "durable-workflow-")), "db.sqlite");
  let executionId = "";
  const first = Effect.gen(function* () {
    reset();
    executionId = yield* Order.execute({ id: "o-2", amount: 5 }, { discard: true });
    yield* Effect.sleep("500 millis");
    expect(Option.getOrThrow(yield* Order.poll(executionId))._tag).toBe("Suspended");
    expect(counts).toEqual({ body: 1, charge: 1, ship: 0 });
  }).pipe(Effect.provide(clusterEngine(file)));
  const second = Effect.gen(function* () {
    reset(); // stands for "a new process": nothing in memory is carried over
    const token = DurableDeferred.tokenFromExecutionId(Approval, { workflow: Order, executionId });
    yield* DurableDeferred.succeed(Approval, { token, value: "grace" });
    const out = yield* Order.execute({ id: "o-2", amount: 5 });
    expect(out).toBe(`${executionId.length}:paid:5:grace`);
    expect(counts.charge).toBe(0); // the stored result was used, the charge did not run in this "process"
    expect(counts.ship).toBe(1);
    expect(counts.body).toBeGreaterThanOrEqual(1);
    console.log("workflow cluster restart counts:", JSON.stringify(counts));
  }).pipe(Effect.provide(clusterEngine(file)));
  return Effect.andThen(first, second);
});

it.live("workflow: a durable clock longer than the threshold survives a restart of the engine", () => {
  const file = join(mkdtempSync(join(tmpdir(), "durable-workflow-")), "db.sqlite");
  const Nap = Workflow.make("Nap", { payload: { id: Schema.String }, success: Schema.Int, idempotencyKey: ({ id }) => id });
  let wakes = 0;
  const NapLive = Nap.toLayer(
    Effect.fnUntraced(function* () {
      yield* DurableClock.sleep({ name: "nap", duration: "1500 millis", inMemoryThreshold: 0 });
      return ++wakes;
    }),
  );
  const engine = NapLive.pipe(
    Layer.provideMerge(ClusterWorkflowEngine.layer),
    Layer.provideMerge(
      SingleRunner.layer({ runnerStorage: "memory", shardingConfig: { entityMessagePollInterval: "100 millis" } }),
    ),
    Layer.provideMerge(SqliteClient.layer({ filename: file })),
    Layer.provide(NodeCrypto.layerDigest),
    Layer.orDie,
  );
  let executionId = "";
  const first = Effect.gen(function* () {
    executionId = yield* Nap.execute({ id: "n-1" }, { discard: true });
    yield* Effect.sleep("300 millis");
    expect(Option.getOrThrow(yield* Nap.poll(executionId))._tag).toBe("Suspended");
  }).pipe(Effect.provide(engine));
  const second = Effect.gen(function* () {
    wakes = 0;
    const started = Date.now();
    const out = yield* Nap.execute({ id: "n-1" }); // nothing new is scheduled: the stored clock must fire
    console.log("workflow clock woke after restart in ms:", Date.now() - started);
    expect(out).toBe(1);
  }).pipe(Effect.provide(engine));
  return Effect.andThen(first, second);
});
