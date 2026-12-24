// What happens to messages already accepted when the program under them changes. Kalfa's rule (saved-state.md): stop
// and say so, never guess, never rewrite.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ClusterSchema, Entity } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { expect } from "vitest";
import { inProcess, state } from "../../../contenders/cluster/kernel.ts";
import { Host, Watch, WatchLive } from "../../../contenders/cluster/programs/watch.ts";
import { Layer } from "effect";
import { file, life, logs, replies, rows, stored, wait, world } from "../lab.ts";

const key = Schema.String;
const texts = state("texts", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const keep = (text: string) => Effect.asVoid(texts.update((all) => [...all, text]));
const make = <const Rpcs extends ReadonlyArray<Rpc.Any>>(rpcs: Rpcs) =>
  Entity.make("Box", rpcs as any).annotateRpcs(ClusterSchema.Persisted, true).annotateRpcs(ClusterSchema.WithTransaction, true) as any;

// Version 1, and three later versions of the same program.
const V1 = make([Rpc.make("put", { payload: { key, text: Schema.String }, success: Schema.String, primaryKey: (p: any) => p.key })]);
const v1 = V1.toLayer({ put: ({ payload }: any) => Effect.as(keep(payload.text), "ok") }).pipe(inProcess);
const V2 = make([Rpc.make("put", { payload: { key, text: Schema.String, tag: Schema.String }, success: Schema.String, primaryKey: (p: any) => p.key })]);
const v2 = V2.toLayer({ put: ({ payload }: any) => Effect.as(keep(payload.text + payload.tag), "ok") }).pipe(inProcess);
const Renamed = make([Rpc.make("add", { payload: { key, text: Schema.String }, success: Schema.String, primaryKey: (p: any) => p.key })]);
const renamed = Renamed.toLayer({ add: ({ payload }: any) => Effect.as(keep(payload.text), "ok") }).pipe(inProcess);
const NewReply = make([Rpc.make("put", { payload: { key, text: Schema.String }, success: Schema.Struct({ at: Schema.Int }), primaryKey: (p: any) => p.key })]);
const newReply = NewReply.toLayer({ put: ({ payload }: any) => Effect.as(keep(payload.text), { at: 1 }) }).pipe(inProcess);

/** Accepts one message and closes the app before anything handles it. */
const accept = (f: string) =>
  life(world(f, []), Effect.gen(function* () {
    yield* (yield* V1.client)("b").put({ key: "m1", text: "please keep me" }, { discard: true });
    yield* wait(100);
  }) as any);
const unhandled = (f: string) => rows(f, "SELECT count(*) AS n FROM cluster_messages WHERE processed = 0")[0].n;

it.live("a payload that gained a field: the accepted input is answered with a failure on disk, and is dead for good", () =>
  Effect.gen(function* () {
    const f = file();
    yield* accept(f);
    expect(unhandled(f)).toBe(1);
    logs.length = 0;
    yield* life(world(f, [v2]), wait(500));
    // Not stopped, not kept for later: marked as handled, with a defect as its reply. Nothing at warning level.
    expect(unhandled(f)).toBe(0);
    expect(replies(f)[0]!.payload).toContain("MalformedMessage");
    expect(logs).toEqual([]);
    // The old code comes back (a rollback of the release). The input never runs, and its key is burnt.
    yield* life(world(f, [v1]), Effect.gen(function* () {
      yield* wait(300);
      const again = yield* Effect.exit((yield* V1.client)("b").put({ key: "m1", text: "please keep me" }));
      expect(again._tag).toBe("Failure");
    }) as any);
    expect(stored(f, "Box/b/texts")).toBeUndefined();
  }), 20_000);

it.live("an input that was renamed: what happens to the stored one", () =>
  Effect.gen(function* () {
    const f = file();
    yield* accept(f);
    logs.length = 0;
    yield* life(world(f, [renamed]), wait(500));
    console.log("renamed input:", JSON.stringify({ unhandled: unhandled(f), replies: replies(f), logs }).slice(0, 700));
    yield* life(world(f, [v1]), wait(400));
    console.log("renamed input, old code back:", JSON.stringify({ unhandled: unhandled(f), texts: stored(f, "Box/b/texts") ?? "never ran" }));
    expect(stored(f, "Box/b/texts")).toBeUndefined();
  }), 20_000);

it.live("a program that is missing at start for longer than the time limit: its inputs are answered with a failure on disk", () =>
  Effect.gen(function* () {
    const f = file();
    yield* accept(f);
    // The limit is 1 minute by default (2 when no program registers at all). Shortened here.
    yield* life(world(f, [], { config: { entityRegistrationTimeout: "300 millis" } }), wait(1200));
    expect(unhandled(f)).toBe(0);
    expect(replies(f)[0]!.payload).toContain("not registered");
    yield* life(world(f, [v1]), wait(300));
    expect(stored(f, "Box/b/texts")).toBeUndefined(); // the program is back, its input is not
  }), 20_000);

it.live("a reply whose shape changed: the resend that dedup exists for", () =>
  Effect.gen(function* () {
    const f = file();
    yield* life(world(f, [v1]), Effect.gen(function* () { yield* (yield* V1.client)("b").put({ key: "m1", text: "x" }); }) as any);
    const exit: any = yield* life(world(f, [newReply]), Effect.gen(function* () {
      return yield* (yield* NewReply.client)("b").put({ key: "m1", text: "x" }).pipe(Effect.exit, Effect.timeoutOption("3 seconds"));
    }) as any);
    console.log("changed reply:", JSON.stringify(exit).slice(0, 400));
    expect(exit._tag === "Some" && exit.value._tag === "Success").toBe(false);
    expect(stored(f, "Box/b/texts")).toEqual(["x"]); // the step itself is still once
  }), 20_000);

it.live("Watch's timer is one stored message. When that message is answered with a failure, Watch stops for good", () =>
  Effect.gen(function* () {
    const f = file();
    let asked = 0;
    const host = Layer.succeed(Host, { changes: () => Effect.sync(() => (asked++, [])) });
    const watch = WatchLive.pipe(Layer.provide(host)) as Layer.Layer<never, never, any>;
    yield* life(world(f, [watch]), Effect.gen(function* () {
      yield* (yield* Watch.client)("repo").start({ key: "1", everyMillis: 100 });
      yield* wait(500);
    }) as any);
    expect(asked).toBeGreaterThan(2);
    // One run of the app without Watch in it, longer than the time limit.
    yield* life(world(f, [v1], { config: { entityRegistrationTimeout: "200 millis" } }), wait(900));
    asked = 0;
    yield* life(world(f, [watch]), Effect.gen(function* () {
      yield* wait(500);
      expect(asked).toBe(0);
      // Asking it to start again does not help: its state still says that it runs.
      yield* (yield* Watch.client)("repo").start({ key: "2", everyMillis: 100 });
      yield* wait(500);
      expect(asked).toBe(0);
    }) as any);
    expect(stored(f, "Watch/repo/every")).toBe(100);
  }), 20_000);
