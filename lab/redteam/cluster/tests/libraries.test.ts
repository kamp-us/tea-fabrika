// The stranger's library, two libraries together, undo's holes, and identity.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ClusterSchema, Entity } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { expect } from "vitest";
import { inProcess, state } from "../../../contenders/cluster/kernel.ts";
import * as Undo from "../../../contenders/cluster/libs/undo.ts";
import { file, life, stored, wait, world } from "../lab.ts";
import * as Audit from "../stranger.ts";

// One program whose steps each test gives by name.
const steps = new Map<string, Effect.Effect<any, any, any>>();
const Run = Entity.make("Run", [
  Rpc.make("run", { payload: { key: Schema.String, step: Schema.String }, success: Schema.Any, error: Schema.Any, primaryKey: (p) => p.key }),
]).annotateRpcs(ClusterSchema.Persisted, true).annotateRpcs(ClusterSchema.WithTransaction, true);
const RunLive = Run.toLayer({
  run: ({ payload }) => Effect.suspend(() => steps.get(payload.step)!).pipe(Effect.map((v) => v ?? null), Effect.mapError((e) => String(e?._tag ?? e))) as any,
}).pipe(inProcess) as any;
let n = 0;
const runner = (id: string) => (name: string, step: Effect.Effect<any, any, any>): Effect.Effect<any, any, any> =>
  Effect.gen(function* () {
    steps.set(name, step);
    return yield* (yield* Run.client)(id).run({ key: `k${n++}`, step: name }).pipe(Effect.timeout("3 seconds"));
  });
const list = state("list", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const add = (text: string) => list.update((all) => [...all, text]);

it.live("the audit trail alone works on the public surface, but it cannot keep a line about a step that fails", () =>
  Effect.gen(function* () {
    const f = file();
    const audit = Audit.make();
    yield* life(world(f, [RunLive]), Effect.gen(function* () {
      const run = runner("a");
      yield* run("ok", audit.kept("add", "me")(add("x")));
      yield* Effect.flip(run("bad", audit.kept("add", "me")(Effect.andThen(add("y"), Effect.fail("boom")))));
    }));
    expect(stored(f, "Run/a/audit/lines").map((l: any) => [l.what, l.changed, l.ended])).toEqual([["add", ["list"], "ok"]]);
    expect(stored(f, "Run/a/list")).toEqual(["x"]);
  }));

it.live("audit inside undo: undo sees none of the step's writes, in silence", () =>
  Effect.gen(function* () {
    const f = file();
    const [audit, undo] = [Audit.make(), Undo.make({ skip: ["audit/lines"] })];
    yield* life(world(f, [RunLive]), Effect.gen(function* () {
      const run = runner("a");
      yield* run("add", undo.tracked(audit.kept("add", "me")(add("x"))));
      expect(yield* Effect.flip(run("undo", undo.undo))).toBe("NothingToUndo");
    }));
    expect(stored(f, "Run/a/list")).toEqual(["x"]);
  }));

it.live("undo inside audit: the trail says the step changed nothing but undo's own stack", () =>
  Effect.gen(function* () {
    const f = file();
    const [audit, undo] = [Audit.make(), Undo.make()];
    yield* life(world(f, [RunLive]), runner("a")("add", audit.kept("add", "me")(undo.tracked(add("x")))));
    expect(stored(f, "Run/a/audit/lines")[0].changed).toEqual(["undo/stacks"]);
  }));

it.live("undo puts back a whole old value: a later write by a step that is not tracked is lost", () =>
  Effect.gen(function* () {
    const f = file();
    const undo = Undo.make();
    yield* life(world(f, [RunLive]), Effect.gen(function* () {
      const run = runner("a");
      yield* run("tracked", undo.tracked(add("x")));
      yield* run("untracked", add("arrived later"));
      yield* run("undo", undo.undo);
    }));
    expect(stored(f, "Run/a/list") ?? "row gone").toBe("row gone"); // "arrived later" went with it
  }));

it.live("undo after the state changed its shape brings the old shape back, and the program can no longer read its state", () =>
  Effect.gen(function* () {
    const f = file();
    const undo = Undo.make();
    const byId = state("list", { schema: Schema.Record(Schema.String, Schema.String), defaultValue: () => ({}) });
    yield* life(world(f, [RunLive]), Effect.gen(function* () {
      const run = runner("a");
      yield* run("one", undo.tracked(add("x")));
      yield* run("two", undo.tracked(add("y")));
      yield* run("migrate", Effect.flatMap(list.get, (l) => byId.set(Object.fromEntries(l.map((t, i) => [String(i), t]))))); // T7 (c)
      yield* run("read", byId.get);
      yield* run("undo", undo.undo);
      const read = yield* Effect.exit(run("read again", byId.get));
      expect(read._tag).toBe("Failure"); // no answer: the entity restarts in a loop
    }));
    expect(stored(f, "Run/a/list")).toEqual(["x"]);
  }), 20_000);

it.live("two processes can share one state: the key joins process id and state name with a slash", () =>
  Effect.gen(function* () {
    const f = file();
    const size = (path: string) => state(path, { schema: Schema.Int, defaultValue: () => 0 }); // a state per path, as in T8
    yield* life(world(f, [RunLive]), Effect.gen(function* () {
      yield* runner("docs")("set", size("guide/a.md").set(7));
      expect(yield* runner("docs/guide")("get", size("a.md").get)).toBe(7);
    }));
  }));

it.live("a background fiber that adds to a state while steps add to it, with nothing but `update`", () =>
  Effect.gen(function* () {
    const f = file();
    const count = state("count", { schema: Schema.Int, defaultValue: () => 0 });
    let lost = 0;
    const Bg = Entity.make("Bg", [Rpc.make("inc", { payload: { key: Schema.String }, primaryKey: (p) => p.key })])
      .annotateRpcs(ClusterSchema.Persisted, true).annotateRpcs(ClusterSchema.WithTransaction, true);
    const live = Bg.toLayer(Effect.gen(function* () {
      yield* count.update((n) => n + 1).pipe(Effect.repeat({ times: 299 }), Effect.forkScoped);
      return { inc: () => Effect.asVoid(count.update((n) => n + 1)) };
    })).pipe(inProcess) as any;
    yield* life(world(f, [live]), Effect.gen(function* () {
      const bg = (yield* Bg.client)("b");
      yield* Effect.forEach(Array.from({ length: 100 }, (_, i) => i), (i) => bg.inc({ key: `${i}` }), { concurrency: "unbounded" });
      yield* wait(500);
    }));
    lost = 400 - stored(f, "Bg/b/count");
    console.log("background fiber with bare `update`:", lost, "of 400 additions lost");
  }), 20_000);
