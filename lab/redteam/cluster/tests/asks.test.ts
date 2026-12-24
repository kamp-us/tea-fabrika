// A step is a transaction on the one connection. So nothing a step waits for may itself need the database.
import { it } from "@effect/vitest";
import { Effect, Fiber, Layer, Schema } from "effect";
import { ClusterSchema, ClusterWorkflowEngine, Entity } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { Activity, Workflow } from "effect/workflow";
import { expect } from "vitest";
import { connect, inProcess, state } from "../../../contenders/cluster/kernel.ts";
import { found, Notes, NotesLive } from "../../../contenders/cluster/programs/notes.ts";
import { Brief } from "../../../contenders/cluster/programs/brief.ts";
import { file, life, rows, stored, wait, world } from "../lab.ts";

const key = Schema.String;
const input = <const T extends string>(tag: T) => Rpc.make(tag, { payload: { key }, success: Schema.String, primaryKey: (p: any) => p.key });
const step = (e: any) => e.annotateRpcs(ClusterSchema.Persisted, true).annotateRpcs(ClusterSchema.WithTransaction, true) as any;

const Other = step(Entity.make("Other", [input("ask")]));
const OtherLive = Other.toLayer({ ask: () => Effect.succeed("answer") });
const Asker = step(Entity.make("Asker", [input("go")]));
const AskerLive = Asker.toLayer(Effect.gen(function* () {
  const other = (yield* Other.client)("o");
  return { go: ({ payload }: any) => other.ask({ key: payload.key }).pipe(Effect.orDie) };
}));

it.live("a step that asks another program and waits for the answer hangs, and every other program with it", () =>
  (Effect.gen(function* () {
    const f = file();
    const app = world(f, [OtherLive, AskerLive, NotesLive]);
    const result: any = yield* life(app, Effect.gen(function* () {
      const notes = (yield* Notes.client)("mine");
      yield* notes.save({ key: "0", text: "before" });
      const ask = yield* Effect.forkChild((yield* Asker.client)("a").go({ key: "1" }).pipe(Effect.timeoutOption("4 seconds")));
      yield* wait(300);
      const bystander = yield* notes.save({ key: "2", text: "meanwhile" }).pipe(Effect.timeoutOption("2 seconds"));
      return { ask: (yield* Fiber.join(ask) as any)._tag, bystander: bystander._tag };
    }) as any).pipe(Effect.timeoutOption("15 seconds")) as any;
    console.log("asking inside a step:", JSON.stringify(result));
    expect(result.value).toEqual({ ask: "None", bystander: "None" });
  }) as Effect.Effect<void>), 40_000);

it.live("a missing receiver blocks not its sender alone, as the builder says, but every program on the file", () =>
  (Effect.gen(function* () {
    const f = file();
    const app = world(f, [NotesLive], { wires: [connect({ from: [Notes, "mine"], event: found, to: [Brief, "brief"], input: "heard" })] });
    const result: any = yield* life(app, Effect.gen(function* () {
      const notes = yield* Notes.client;
      yield* notes("other").save({ key: "0", text: "before" });
      yield* notes("mine").find({ key: "1", text: "" }, { discard: true });
      yield* wait(300);
      return yield* notes("other").save({ key: "2", text: "meanwhile" }).pipe(Effect.timeoutOption("3 seconds"));
    }) as any).pipe(Effect.timeoutOption("15 seconds"));
    console.log("missing receiver, another process's save:", JSON.stringify(result));
    expect(result.value._tag).toBe("None");
  }) as Effect.Effect<void>), 40_000);

const Ask = Workflow.make("Ask", { payload: { key: Schema.String }, success: Schema.String, idempotencyKey: (p) => p.key });
const AskLive = Ask.toLayer((p) => Activity.make({ name: "host", success: Schema.String, execute: Effect.succeed(`answer to ${p.key}`) }));
const Direct = step(Entity.make("Direct", [input("go")]));
const DirectLive = Direct.toLayer({ go: ({ payload }: any) => Ask.execute({ key: payload.key }) });

it.live("a workflow Activity awaited inside a transactional step hangs too: law 2 cannot be bought from inside the step", () =>
  (Effect.gen(function* () {
    const f = file();
    const programs = Layer.mergeAll(AskLive, DirectLive as any, NotesLive).pipe(Layer.provideMerge(ClusterWorkflowEngine.layer)) as any;
    const result: any = yield* life(world(f, [programs]), Effect.gen(function* () {
      const go = yield* (yield* Direct.client)("d").go({ key: "1" }).pipe(Effect.timeoutOption("4 seconds")) as any;
      return go._tag;
    }) as any).pipe(Effect.timeoutOption("15 seconds"));
    console.log("activity inside a step:", JSON.stringify(result));
    expect(result.value).toBe("None");
  }) as Effect.Effect<void>), 40_000);

const seen = state("seen", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const Slow = step(Entity.make("Slow", [input("slow"), input("quick")]));
const SlowLive = Slow.toLayer({
  slow: () => Effect.as(Effect.sleep(1000), "slow"),
  quick: ({ payload }: any) => Effect.as(seen.update((s) => [...s, payload.key]), "quick"),
}).pipe(inProcess);

it.live("while any step waits, a new input is not even accepted: a caller that gives up, or a kill, loses it", () =>
  (Effect.gen(function* () {
    const f = file();
    const out = yield* life(world(f, [SlowLive]), Effect.gen(function* () {
      const slow = (yield* Slow.client)("s");
      yield* slow.slow({ key: "s1" }, { discard: true });
      yield* wait(200);
      const waited = yield* slow.quick({ key: "q1" }).pipe(Effect.timeoutOption("200 millis"));
      const duringTheStep = rows(f, "SELECT tag FROM cluster_messages WHERE kind = 0").map((r) => ({ tag: r.tag }));
      yield* wait(2000);
      const ran = stored(f, "Slow/s/seen") ?? [];
      const again = yield* slow.quick({ key: "q1" }).pipe(Effect.exit, Effect.timeoutOption("2 seconds"));
      return { waited: waited._tag, duringTheStep, ran, again: JSON.stringify(again).slice(0, 200), ranAfter: stored(f, "Slow/s/seen") ?? [] };
    }) as any) as any;
    console.log("caller gave up:", JSON.stringify(out));
    // The input was never accepted: while a step waits, its transaction keeps every new input out of the inbox.
    expect(out.waited).toBe("None");
    expect(out.duringTheStep).toEqual([{ tag: "slow" }]);
    expect(out.ran).toEqual([]);
    expect(out.ranAfter).toEqual(["q1"]); // sending it again under the same key is safe
  }) as Effect.Effect<void>), 30_000);
