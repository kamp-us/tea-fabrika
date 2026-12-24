// Probes that ask the Kalfa question of upstream: "a process with durable state, one message per step".
// Law 1: a stop at any step is the same run as no stop. Law 2: a replay never repeats outside work.
import { NodeCrypto } from "@effect/platform-node";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { ClusterSchema, Entity, SingleRunner } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { SqlClient } from "effect/sql";
import { Activity, DurableDeferred, Workflow, WorkflowEngine } from "effect/workflow";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it as test } from "vitest";

const dir = () => mkdtempSync(join(tmpdir(), "durable-fit-"));

// ---- Law 1 on an Entity: the state lives in a SQL row, every message is Persisted and WithTransaction.
const Add = Rpc.make("Add", { payload: { id: Schema.String, n: Schema.Int }, success: Schema.Int, primaryKey: ({ id }) => id });
const Counter = Entity.make("Counter", [Add])
  .annotateRpcs(ClusterSchema.Persisted, true)
  .annotateRpcs(ClusterSchema.WithTransaction, true);
const CounterLive = Counter.toLayer(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { entityId } = yield* Entity.CurrentAddress;
    yield* sql`CREATE TABLE IF NOT EXISTS state (id TEXT PRIMARY KEY, json TEXT NOT NULL)`.pipe(Effect.orDie);
    return Counter.of({
      Add: ({ payload }) =>
        Effect.gen(function* () {
          const rows = yield* sql<{ json: string }>`SELECT json FROM state WHERE id = ${entityId}`;
          const before = rows[0] === undefined ? { total: 0, seen: 0 } : (JSON.parse(rows[0].json) as { total: number; seen: number });
          const after = { total: before.total * 2 + payload.n, seen: before.seen + 1 }; // order matters
          yield* sql`INSERT INTO state (id, json) VALUES (${entityId}, ${JSON.stringify(after)})
                     ON CONFLICT (id) DO UPDATE SET json = excluded.json`;
          return after.total;
        }).pipe(Effect.orDie),
    });
  }),
);
const cluster = (filename: string) =>
  CounterLive.pipe(
    Layer.provideMerge(SingleRunner.layer({ runnerStorage: "memory" })),
    Layer.provideMerge(SqliteClient.layer({ filename })),
    Layer.provide(NodeCrypto.layerDigest),
    Layer.orDie,
  );
const send = (m: { id: string; n: number }) =>
  Effect.gen(function* () {
    return yield* (yield* Counter.client)("p").Add(m);
  });
const messages = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `m${n}`, n }));

it.live("law 1, entity + SQL state: stopping after every message gives the same run as never stopping", () =>
  Effect.gen(function* () {
    const whole = yield* Effect.forEach(messages, send).pipe(Effect.provide(cluster(join(dir(), "a.sqlite"))));
    const cutFile = join(dir(), "b.sqlite");
    // A new layer for each message: everything in memory is dropped between steps, only the file is kept.
    const cut = yield* Effect.forEach(messages, (m) => send(m).pipe(Effect.provide(cluster(cutFile))));
    expect(cut).toEqual(whole);
    // And sending every message a second time after a restart changes nothing: the stored replies answer.
    const again = yield* Effect.forEach(messages, send).pipe(Effect.provide(cluster(cutFile)));
    expect(again).toEqual(whole);
  }),
);

// ---- Law 2 on an Entity, with a real kill.
const script = join(import.meta.dirname, "crash/entity-outside.ts");
const run = (file: string, log: string, how: "plain" | "activity", mode: "send" | "resume") =>
  spawnSync(process.execPath, ["--no-warnings", script, file, log, how, mode], { encoding: "utf8", timeout: 15_000 });

test("law 2, entity handler does the outside work itself: a kill before the reply repeats the work", () => {
  const d = dir();
  const [file, log] = [join(d, "db.sqlite"), join(d, "log")];
  writeFileSync(log, "");
  expect(run(file, log, "plain", "send").status).toBe(9);
  const second = run(file, log, "plain", "resume");
  expect(second.stderr).toBe("");
  expect(JSON.parse(second.stdout.trim())).toEqual({ answer: "answer:m1", outsideCalls: 2 }); // done twice
});

test("law 2, the outside work is a workflow Activity named by the message key: the kill does not repeat it", () => {
  const d = dir();
  const [file, log] = [join(d, "db.sqlite"), join(d, "log")];
  writeFileSync(log, "");
  expect(run(file, log, "activity", "send").status).toBe(9);
  const second = run(file, log, "activity", "resume");
  expect(second.stderr).toBe("");
  expect(JSON.parse(second.stdout.trim())).toEqual({ answer: "answer:m1", outsideCalls: 1 }); // recorded once
});

// ---- A workflow as a long-lived process: one named wait per message. What does each new message cost?
const Inbox = Workflow.make("Inbox", { payload: { id: Schema.String, stopAt: Schema.Int }, success: Schema.Int, idempotencyKey: ({ id }) => id });
const message = (i: number) => DurableDeferred.make(`message/${i}`, { success: Schema.Int });
const cost = { bodies: 0, steps: 0, applied: 0 };
const InboxLive = Inbox.toLayer(
  Effect.fnUntraced(function* ({ stopAt }) {
    cost.bodies++;
    let total = 0;
    for (let i = 0; i < stopAt; i++) {
      cost.steps++; // every pass of the loop, also the replayed ones
      const n = yield* DurableDeferred.await(message(i));
      total = yield* Activity.make({
        name: `apply/${i}`,
        success: Schema.Int,
        execute: Effect.sync(() => (cost.applied++, total * 2 + n)),
      });
    }
    return total;
  }),
);

it.live("a workflow used as an inbox loop replays the whole history for every new message (quadratic)", () =>
  Effect.gen(function* () {
    const N = 20;
    const executionId = yield* Inbox.execute({ id: "p", stopAt: N }, { discard: true });
    for (let i = 0; i < N; i++) {
      const token = DurableDeferred.tokenFromExecutionId(message(i), { workflow: Inbox, executionId });
      yield* DurableDeferred.succeed(message(i), { token, value: i });
      yield* Effect.sleep("10 millis");
    }
    yield* Inbox.execute({ id: "p", stopAt: N });
    console.log("inbox workflow cost for 20 messages:", JSON.stringify(cost));
    expect(cost.applied).toBe(N); // each step's work ran once
    expect(cost.bodies).toBeGreaterThanOrEqual(N); // the body started again for each message
    expect(cost.steps).toBeGreaterThanOrEqual((N * (N + 1)) / 2); // 1 + 2 + ... + N passes of the loop
  }).pipe(Effect.provide(InboxLive.pipe(Layer.provideMerge(WorkflowEngine.layerMemory)))),
);
