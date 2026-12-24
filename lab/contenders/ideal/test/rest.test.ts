/** T1, T4, T6, T11, T12 and what happens to a message when the receiver is down. */
import { it } from "@effect/vitest";
import { Deferred, Duration, Effect, Fiber, Layer, Schedule, Schema } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import { Process, Program, State } from "../kalfa/index.ts";
import { Brief } from "../programs/Brief.ts";
import { Notes, notes as notesState } from "../programs/Notes.ts";
import * as Watch from "../programs/Watch.ts";
import { host, said, settle, start, worktree } from "./kit.ts";

class Refused extends Schema.TaggedError<Refused>()("Refused", { why: Schema.String }) {}
class Done extends Schema.TaggedClass<Done>()("done", {}) {}
const a = State.make("a", { schema: Schema.Int, initial: 0 });
const b = State.make("b", { schema: Schema.Int, initial: 0 });

it.effect("T1 a step writes two states, builds an event, then fails: nothing of it is visible, and the error is typed", () =>
  Effect.gen(function* () {
    const Failing = Program.make("failing", {
      go: Program.input({ payload: Schema.Struct({ fail: Schema.Boolean }), says: [Done] }, function* ({ fail }) {
        yield* State.set(a, 1);
        yield* State.set(b, 1);
        const event = new Done();
        if (fail) return yield* new Refused({ why: "asked to fail" });
        return event;
      }),
    });
    const store = new Map();
    const process = yield* start(Failing, "failing-1", store);
    const error = yield* Effect.flip(process.send.go({ fail: true }));
    expect(error).toEqual(new Refused({ why: "asked to fail" }));
    expect(yield* process.query(Effect.all([State.get(a), State.get(b)]))).toEqual([0, 0]);
    expect(yield* said(process)).toEqual([]);
    expect(store.get("failing-1")).toBeUndefined();
    expect(yield* process.send.go({ fail: false })).toEqual([new Done()]);
  }),
);

it.effect("T4 100 saves at once give 100 notes with 100 ids, and two processes of Notes share nothing", () =>
  Effect.gen(function* () {
    const store = new Map();
    const one = yield* start(Notes, "notes-1", store);
    const two = yield* start(Notes, "notes-2", store);
    const saved = yield* Effect.forEach(
      Array.from({ length: 100 }, (_, index) => index),
      (index) => one.send.save({ text: `note ${index}` }),
      { concurrency: "unbounded" },
    );
    expect(new Set(saved.flat().map((event) => event.note.id)).size).toBe(100);
    expect((yield* one.query(State.get(notesState))).length).toBe(100);
    expect((yield* two.query(State.get(notesState))).length).toBe(0);
    const [first] = yield* two.send.save({ text: "mine" });
    expect(first?.note.id).toBe(1);
  }),
);

it.effect("T4 a library's background fiber writes a state while steps run: its write is a step too, so none is lost", () =>
  Effect.gen(function* () {
    const beats = State.make("Heart/beats", { schema: Schema.Int, initial: 0 });
    const Busy = Program.make("busy", {
      work: Program.input({ payload: Schema.Struct({}), says: [] }, function* () {
        const before = yield* State.get(a);
        yield* Effect.yieldNow; // give the other fiber every chance to cut in
        yield* State.set(a, before + 1);
      }),
      beat: Program.input({ payload: Schema.Struct({}), says: [] }, function* () {
        yield* State.update(beats, (n) => n + 1);
        yield* State.update(a, (n) => n + 1000);
      }),
    });
    const process = yield* start(Busy, "busy-1", new Map());
    const heart = yield* Effect.forkChild(Effect.repeat(process.send.beat({}), Schedule.recurs(49)));
    yield* Effect.forEach(Array.from({ length: 50 }), () => process.send.work({}), { concurrency: "unbounded" });
    yield* Fiber.join(heart);
    expect(yield* process.query(Effect.all([State.get(a), State.get(beats)]))).toEqual([50 + 50 * 1000, 50]);
  }),
);

it.effect("T6 the same message twice under one id is one step, and the second send gets the first one's events", () =>
  Effect.gen(function* () {
    const store = new Map();
    const notes = yield* start(Notes, "notes-1", store);
    const first = yield* notes.send.save({ text: "once" }, { id: "m1" });
    const second = yield* notes.send.save({ text: "once" }, { id: "m1" });
    const third = yield* (yield* start(Notes, "notes-1", store)).send.save({ text: "once" }, { id: "m1" }); // and after a restart
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(store.get("notes-1")?.length).toBe(1);
  }),
);

it.effect("T11 a slow step holds its own process and no other: one input at a time, by design", () =>
  Effect.gen(function* () {
    const store = new Map();
    const scripted = host([{ path: "src/a.ts", change: "c1" }]);
    const inHost = yield* Deferred.make<void>();
    scripted.during = Effect.andThen(Deferred.succeed(inHost, undefined), Effect.sleep("1 minute"));
    const watch = yield* start(Watch.make({ folder: ".", every: Duration.seconds(5) }), "watch-1", store, { layer: worktree(scripted) });
    const notes = yield* start(Notes, "notes-1", store);
    const slow = yield* Effect.forkChild(watch.send.scan({}));
    yield* Deferred.await(inHost);
    const waiting = yield* Effect.forkChild(watch.send.scan({}));
    yield* notes.send.save({ text: "another process is not held" });
    yield* TestClock.adjust("59 seconds");
    expect(scripted.asked).toBe(1); // the second scan has not started
    expect(waiting.pollUnsafe()).toBeUndefined();
    yield* TestClock.adjust("1 minute");
    yield* Fiber.join(slow);
    yield* TestClock.adjust("1 minute");
    yield* Fiber.join(waiting);
    expect(scripted.asked).toBe(2);
  }),
);

it.effect("T12 Watch's every so often across a restart: no scan before it is due, no change told twice, none lost", () =>
  Effect.gen(function* () {
    const store = new Map();
    const scripted = host([{ path: "src/a.ts", change: "c1" }]);
    const watching = Watch.make({ folder: ".", every: Duration.seconds(5) });
    /** One life of the process: it sends itself `poll` every second until its scope closes. */
    const life = (duration: Duration.Input) =>
      Effect.gen(function* () {
        const watch = yield* start(watching, "watch-1", store, { layer: worktree(scripted) });
        yield* Effect.forkScoped(Effect.repeat(watch.send.poll({}), Schedule.spaced("1 second")));
        yield* TestClock.adjust(duration);
        return yield* said(watch);
      }).pipe(Effect.scoped);

    expect(yield* life("2 seconds")).toEqual(["changed"]);
    expect(scripted.asked).toBe(1);
    // Restart at second 2. The driver polls at once, and the step sees that no scan is due until second 5.
    scripted.changes = [{ path: "src/a.ts", change: "c1" }, { path: "src/b.ts", change: "c1" }];
    expect(yield* life("2 seconds")).toEqual(["changed"]);
    expect(scripted.asked).toBe(1);
    // Restart at second 4, and run past second 5: one scan, and only the new change is told.
    expect(yield* life("2 seconds")).toEqual(["changed", "changed"]);
    expect(scripted.asked).toBe(2);
    expect(yield* life("10 seconds")).toEqual(["changed", "changed"]);
    expect(scripted.asked).toBe(4);
  }),
);

it.effect("a receiver that is down misses nothing: the sender's journal keeps the events until it is back", () =>
  Effect.gen(function* () {
    const store = new Map();
    const notes = yield* start(Notes, "notes-1", store);
    yield* notes.send.save({ text: "rework src/a.ts" });
    yield* notes.send.find({ text: "" }); // Brief is not running
    yield* notes.send.find({ text: "rework" }); // a search, which Brief leaves out, but still handles
    const restarted = yield* start(Notes, "notes-1", store); // and the sender restarts too
    yield* Effect.gen(function* () {
      const brief = yield* start(Brief, "brief-1", store);
      yield* Process.connect(restarted, brief, { found: "heard" });
      yield* settle(brief, 2);
      expect(yield* brief.position("notes-1")).toEqual({ process: "notes-1", seq: 3, index: 0 });
      expect((yield* brief.send.changed(new Watch.Changed({ path: "src/a.ts", change: "c1" })))[0]?._tag).toBe("matched");
    }).pipe(Effect.scoped);
  }),
);

it.effect("a message the receiver refuses is recorded as failed in the receiver's journal, and the connection moves on", () =>
  Effect.gen(function* () {
    class Said extends Schema.TaggedClass<Said>()("said", { n: Schema.Int }) {}
    const Sender = Program.make("sender", {
      say: Program.input({ payload: Schema.Struct({ n: Schema.Int }), says: [Said] }, function* ({ n }) {
        return new Said({ n });
      }),
    });
    const Picky = Program.make("picky", {
      take: Program.input({ payload: Said, says: [Done] }, function* ({ n }) {
        if (n === 2) return yield* new Refused({ why: "two is refused" });
        return new Done();
      }),
    });
    const store = new Map();
    const sender = yield* start(Sender, "sender-1", store);
    const picky = yield* start(Picky, "picky-1", store);
    yield* Process.connect(sender, picky, { said: "take" });
    for (const n of [1, 2, 3]) yield* sender.send.say({ n });
    yield* settle(picky, 3);
    expect((yield* picky.history).map((step) => step.failed === undefined ? "done" : "failed")).toEqual(["done", "failed", "done"]);
    expect((yield* picky.history)[1]?.failed).toContain("two is refused");
  }).pipe(Effect.scoped, Effect.provide(Layer.empty)),
);
