// How long a safe resend lasts, what a sleeping entity forgets, and what one bad value does.
import { it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { ClusterSchema, Entity, MessageRetention } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { SqlClient } from "effect/sql";
import { expect } from "vitest";
import { inProcess, state } from "../../../contenders/cluster/kernel.ts";
import { Notes, NotesLive } from "../../../contenders/cluster/programs/notes.ts";
import { Host, Watch, WatchLive } from "../../../contenders/cluster/programs/watch.ts";
import { file, life, logs, rows, stored, wait, world } from "../lab.ts";

const key = Schema.String;

it.live("a resend is safe exactly as long as the reply row: with upstream's MessageRetention the same key is a second step", () =>
  Effect.gen(function* () {
    const f = file();
    const app = world(f, [NotesLive], { extra: MessageRetention.make({ entity: Notes, retention: "500 millis", interval: "100 millis" }) });
    yield* life(app, Effect.gen(function* () {
      const notes = (yield* Notes.client)("mine");
      const first = yield* notes.save({ key: "m1", text: "once" });
      expect(yield* notes.save({ key: "m1", text: "once" })).toEqual(first);
      yield* wait(1200);
      const late = yield* notes.save({ key: "m1", text: "once" });
      expect(late.id).toBe(2); // the old id ran again
    }) as any);
    expect(stored(f, "Notes/mine/notes").length).toBe(2);
  }));

it.live("without it, every input ever sent stays: rows and bytes for 300 saves and 300 finds", () =>
  Effect.gen(function* () {
    const f = file();
    const times: Array<number> = [];
    yield* life(world(f, [NotesLive]), Effect.gen(function* () {
      const notes = (yield* Notes.client)("mine");
      for (let i = 0; i < 300; i++) {
        const t = performance.now();
        yield* notes.save({ key: `s${i}`, text: `note number ${i} about something` });
        times.push(performance.now() - t);
        yield* notes.find({ key: `f${i}`, text: "" });
      }
    }) as any);
    const mean = (a: Array<number>) => Math.round((10 * a.reduce((x, y) => x + y, 0)) / a.length) / 10;
    const n = (sql: string) => rows(f, sql)[0].n;
    console.log("growth:", JSON.stringify({
      messages: n("SELECT count(*) AS n FROM cluster_messages"),
      replies: n("SELECT count(*) AS n FROM cluster_replies"),
      replyBytes: n("SELECT sum(length(payload)) AS n FROM cluster_replies"),
      notesBytes: n("SELECT length(value) AS n FROM kalfa_state WHERE id = 'Notes/mine/notes'"),
      undoBytes: n("SELECT length(value) AS n FROM kalfa_state WHERE id = 'Notes/mine/undo/stacks'"),
      saveMsFirst50: mean(times.slice(0, 50)), saveMsLast50: mean(times.slice(-50)),
    }));
    expect(n("SELECT count(*) AS n FROM cluster_replies")).toBe(600);
  }), 60_000);

const beats = state("beats", { schema: Schema.Int, defaultValue: () => 0 });
const Beat = Entity.make("Beat", [Rpc.make("poke", { payload: { key }, primaryKey: (p) => p.key })])
  .annotateRpcs(ClusterSchema.Persisted, true).annotateRpcs(ClusterSchema.WithTransaction, true);
const BeatLive = Beat.toLayer(Effect.gen(function* () {
  // A library's own background fiber, started where the builder's T4c starts one: in the program's build effect.
  yield* beats.update((n) => n + 1).pipe(Effect.andThen(Effect.sleep(50)), Effect.forever, Effect.forkScoped);
  return Beat.of({ poke: () => Effect.void });
})).pipe(inProcess) as Layer.Layer<never, never, any>;

it.live("a library's background fiber stops when the entity is put to sleep, and does not start at boot", () =>
  Effect.gen(function* () {
    const f = file();
    const app = world(f, [BeatLive], { config: { entityMaxIdleTime: "400 millis" } }); // 1 minute by default
    let asleep = 0;
    yield* life(app, Effect.gen(function* () {
      yield* (yield* Beat.client)("b").poke({ key: "1" });
      yield* wait(300);
      expect(stored(f, "Beat/b/beats")).toBeGreaterThan(2);
      yield* wait(6500); // the reaper looks every 5 seconds at the least
      asleep = stored(f, "Beat/b/beats");
      yield* wait(500);
      expect(stored(f, "Beat/b/beats")).toBe(asleep);
    }) as any);
    yield* life(app, wait(600)); // the app starts again: nothing wakes the process
    expect(stored(f, "Beat/b/beats")).toBe(asleep);
  }), 20_000);

it.live("Watch's stored timer does wake a sleeping entity", () =>
  Effect.gen(function* () {
    const f = file();
    let asked = 0;
    const host = Layer.succeed(Host, { changes: () => Effect.sync(() => (asked++, [])) });
    const watch = WatchLive.pipe(Layer.provide(host)) as Layer.Layer<never, never, any>;
    yield* life(world(f, [watch], { config: { entityMaxIdleTime: "200 millis" } }), Effect.gen(function* () {
      yield* (yield* Watch.client)("repo").start({ key: "1", everyMillis: 700 });
      yield* wait(3200);
    }) as any);
    expect(asked).toBeGreaterThanOrEqual(4);
  }));

it.live("the kernel's own defaults: a Watch that asks for every 500 ms gets the poll's 10 seconds", () =>
  Effect.gen(function* () {
    const f = file();
    const asked: Array<number> = [];
    const host = Layer.succeed(Host, { changes: () => Effect.sync(() => (asked.push(Date.now()), [])) });
    const watch = WatchLive.pipe(Layer.provide(host)) as Layer.Layer<never, never, any>;
    yield* life(world(f, [watch], { config: { entityMessagePollInterval: "10 seconds" } }), Effect.gen(function* () {
      yield* (yield* Watch.client)("repo").start({ key: "1", everyMillis: 500 });
      yield* wait(12_000);
    }) as any);
    console.log("every 500 ms under the default poll: scans at", JSON.stringify(asked.map((t) => t - asked[0]!)), "ms");
    expect(asked.length).toBeLessThanOrEqual(3); // 24 were asked for
  }), 20_000);

let calls = 0;
const text = state("value", { schema: Schema.Struct({ n: Schema.String }), defaultValue: () => ({ n: "" }) }); // the old shape
const value = state("value", { schema: Schema.Struct({ n: Schema.Int }), defaultValue: () => ({ n: 0 }) }); // the new one
const Poison = Entity.make("Poison", [
  Rpc.make("read", { payload: { key }, success: Schema.Int, primaryKey: (p) => p.key }),
  Rpc.make("write", { payload: { key }, primaryKey: (p) => p.key }),
  Rpc.make("other", { payload: { key }, success: Schema.String, primaryKey: (p) => p.key }),
]).annotateRpcs(ClusterSchema.Persisted, true).annotateRpcs(ClusterSchema.WithTransaction, true);
const PoisonLive = Poison.toLayer(Poison.of({
  read: () => Effect.gen(function* () {
    calls++; // stands for a call to the host
    return (yield* value.get).n;
  }),
  write: () => text.set({ n: "not a number" }),
  other: () => Effect.succeed("fine"),
})).pipe(inProcess) as Layer.Layer<never, never, any>;

it.live("one stored value that does not decode: the step runs again and again, its outside work with it, over restarts", () =>
  Effect.gen(function* () {
    const f = file();
    calls = 0;
    logs.length = 0;
    const app = world(f, [PoisonLive]);
    yield* life(app, Effect.gen(function* () {
      const p = (yield* Poison.client)("p");
      yield* p.write({ key: "0" });
      yield* p.read({ key: "1" }, { discard: true }); // as an event over a connection arrives: nobody waits
      yield* wait(4000);
      const other = yield* p.other({ key: "2" }).pipe(Effect.exit, Effect.timeoutOption("3 seconds"));
      console.log("poison:", JSON.stringify({ calls, other: other._tag, logged: logs.length, firstLog: logs[0]?.slice(0, 260) }));
      expect(calls).toBeGreaterThan(3);
    }) as any);
    const before = calls;
    yield* life(app, wait(1500)); // the next start picks the loop up again by itself
    console.log("poison after a restart, with nothing sent:", calls - before, "more runs");
    expect(calls).toBeGreaterThan(before);
  }), 30_000);

it.live("the same poison with a caller that gives up: the give-up cancels the stored step, which hides the loop", () =>
  Effect.gen(function* () {
    // This is how the builder's T7 (a) saw later messages still served.
    const f = file();
    const app = world(f, [PoisonLive]);
    yield* life(app, Effect.gen(function* () {
      const p = (yield* Poison.client)("p");
      yield* p.write({ key: "0" });
      yield* p.read({ key: "1" }).pipe(Effect.exit, Effect.timeoutOption("2 seconds"));
      expect(yield* p.other({ key: "2" }).pipe(Effect.timeout("4 seconds"))).toBe("fine");
    }) as any);
    const before = calls;
    yield* life(app, wait(1000));
    expect(calls).toBe(before);
  }) as Effect.Effect<void>, 20_000);
