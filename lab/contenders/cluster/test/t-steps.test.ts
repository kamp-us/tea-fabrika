import { it } from "@effect/vitest";
import { Effect, Fiber, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { expect } from "vitest";
import { state } from "../kernel.ts";
import * as Sequence from "../libs/sequence.ts";
import * as Undo from "../libs/undo.ts";
import { Notes } from "../programs/notes.ts";
import { peek } from "./app.ts";
import { builds, Lab, labApp, steps, wrote } from "./lab.ts";
import { tmpFile } from "./util.ts";

const a = state("a", { schema: Schema.Int, defaultValue: () => 0 });
const b = state("b", { schema: Schema.Int, defaultValue: () => 0 });
const note = (text: string) => ({ id: 0, text, archived: false });
const settle = Effect.sleep("300 millis");

it.live("T1: a step that writes two states, says an event, then fails leaves nothing", () =>
  Effect.gen(function* () {
    let runs = 0;
    steps.set(
      "t1",
      Effect.gen(function* () {
        runs++;
        yield* a.set(1);
        yield* b.set(2);
        yield* wrote.say(note("t1"));
        return yield* Effect.fail("boom");
      }),
    );
    const lab = (yield* Lab.client)("lab");
    expect(yield* Effect.flip(lab.run({ key: "k1", step: "t1" }))).toBe("boom");
    yield* settle;
    expect(yield* peek("Lab/lab/a")).toBeUndefined();
    expect(yield* peek("Lab/lab/b")).toBeUndefined();
    expect(yield* peek("Sink/lab-sink/heard")).toBeUndefined();
    // the failure is the stored reply: the same key again does not run the step again
    expect(yield* Effect.flip(lab.run({ key: "k1", step: "t1" }))).toBe("boom");
    expect(runs).toBe(1);
  }).pipe(Effect.provide(labApp(tmpFile()))));

it.live("T1b: without WithTransaction the same failing step leaves both writes and the event", () =>
  Effect.gen(function* () {
    const lab = (yield* Lab.client)("lab");
    expect(yield* Effect.flip(lab.runFree({ key: "k1", step: "t1" }))).toBe("boom");
    yield* settle;
    expect([yield* peek("Lab/lab/a"), yield* peek("Lab/lab/b"), yield* peek("Sink/lab-sink/heard")]).toEqual([1, 2, ["t1"]]);
  }).pipe(Effect.provide(labApp(tmpFile()))));

it.live("T3: the caller is interrupted between the step's two writes", () =>
  Effect.gen(function* () {
    let between = false;
    let runs = 0;
    steps.set(
      "t3",
      Effect.gen(function* () {
        runs++;
        yield* a.set(1);
        between = true;
        yield* Effect.sleep("400 millis");
        yield* b.set(2);
        return "done";
      }),
    );
    const lab = (yield* Lab.client)("lab");
    const waitBetween = Effect.gen(function* () {
      while (!between) yield* Effect.sleep("10 millis");
      between = false;
    });

    // A persisted input does not belong to its caller: upstream does not bind it to the caller's scope
    // (internal/entityManager.ts:924). The caller goes away, the step finishes whole, the reply is kept.
    const f1 = yield* Effect.forkChild(lab.run({ key: "i1", step: "t3" }));
    yield* waitBetween;
    yield* Fiber.interrupt(f1);
    yield* Effect.sleep("700 millis");
    expect([yield* peek("Lab/lab/a"), yield* peek("Lab/lab/b")]).toEqual([1, 2]);
    expect(yield* lab.run({ key: "i1", step: "t3" })).toBe("done");
    expect(runs).toBe(1);

    // Uninterruptible step: the caller's interrupt does not stop it, it finishes whole
    runs = 0;
    const f2 = yield* Effect.forkChild(lab.runFirm({ key: "i2", step: "t3" }));
    yield* waitBetween;
    yield* Fiber.interrupt(f2).pipe(Effect.forkChild);
    yield* Effect.sleep("900 millis");
    expect([yield* peek("Lab/lab/a"), yield* peek("Lab/lab/b")]).toEqual([1, 2]);
    expect(yield* lab.runFirm({ key: "i2", step: "t3" })).toBe("done");
    expect(runs).toBe(1);
  }).pipe(Effect.provide(labApp(tmpFile()))));

it.live("T3b: the whole runner is shut down between the step's two writes, then built again", () => {
  const file = tmpFile();
  let between = false;
  let runs = 0;
  steps.set(
    "t3b",
    Effect.gen(function* () {
      runs++;
      yield* a.set(1);
      yield* wrote.say(note("t3b"));
      between = true;
      yield* Effect.sleep("400 millis");
      yield* b.set(2);
      return "done";
    }),
  );
  const first = Effect.gen(function* () {
    const lab = (yield* Lab.client)("lab");
    yield* Effect.forkChild(lab.run({ key: "i1", step: "t3b" }));
    while (!between) yield* Effect.sleep("10 millis");
  }).pipe(Effect.provide(labApp(file))); // leaving here closes the layer
  const second = Effect.gen(function* () {
    const seen = [yield* peek("Lab/lab/a"), yield* peek("Lab/lab/b"), yield* peek("Sink/lab-sink/heard")];
    const lab = (yield* Lab.client)("lab");
    expect(yield* lab.run({ key: "i1", step: "t3b" })).toBe("done");
    yield* settle;
    console.log("T3b: after shutdown", JSON.stringify(seen), "runs", runs);
    // A clean shutdown waits for the step in flight: it committed whole before the layer closed. The event was in
    // the outbox and the sink took it after the restart.
    expect(seen).toEqual([1, 2, undefined]);
    expect([yield* peek("Lab/lab/a"), yield* peek("Lab/lab/b"), yield* peek("Sink/lab-sink/heard")]).toEqual([1, 2, ["t3b"]]);
    expect(runs).toBe(1);
  }).pipe(Effect.provide(labApp(file)));
  return Effect.andThen(first, second);
});

it.live("T4: 100 saves at once give 100 notes with 100 ids, and two processes do not share notes", () =>
  Effect.gen(function* () {
    const client = yield* Notes.client;
    const started = Date.now();
    const made = yield* Effect.forEach(
      Array.from({ length: 100 }, (_, i) => i),
      (i) => client("mine").save({ key: `k${i}`, text: `note ${i}` }),
      { concurrency: "unbounded" },
    );
    console.log(`T4: 100 saves took ${Date.now() - started} ms`);
    expect(new Set(made.map((n) => n.id)).size).toBe(100);
    expect((yield* client("mine").find({ key: "f", text: "" })).notes.length).toBe(100);
    yield* client("other").save({ key: "k0", text: "elsewhere" });
    expect((yield* client("other").find({ key: "f", text: "" })).notes.map((n) => n.id)).toEqual([1]);
  }).pipe(Effect.provide(labApp(tmpFile()))));

const beats = state("beats", { schema: Schema.Int, defaultValue: () => 0 });
const background = (go: { on: boolean; done: boolean }, atomic: boolean) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const once = beats.update((n) => n + 1).pipe(Effect.andThen(Effect.yieldNow));
    yield* Effect.gen(function* () {
      while (!go.on) yield* Effect.sleep("5 millis");
      for (let i = 0; i < 50; i++) yield* atomic ? Effect.orDie(sql.withTransaction(once)) : once;
      go.done = true;
    }).pipe(Effect.forkScoped);
  });

for (const atomic of [false, true]) {
  it.live(`T4c: a library's background fiber and steps both add to one state, ${atomic ? "fiber in its own transaction" : "fiber with bare writes"}`, () => {
    const go = { on: false, done: false };
    builds.length = 0;
    builds.push(background(go, atomic));
    steps.set("beat", Effect.gen(function* () {
      const n = yield* beats.get;
      yield* Effect.yieldNow;
      yield* beats.set(n + 1);
    }));
    return Effect.gen(function* () {
      const lab = (yield* Lab.client)("lab");
      yield* lab.run({ key: "warm", step: "beat" });
      go.on = true;
      yield* Effect.forEach(Array.from({ length: 50 }, (_, i) => i), (i) => lab.run({ key: `b${i}`, step: "beat" }));
      while (!go.done) yield* Effect.sleep("10 millis");
      const total = yield* peek("Lab/lab/beats");
      console.log(`T4c atomic=${atomic}: 1 + 50 steps + 50 background writes gave ${total}`);
      if (atomic) expect(total).toBe(101);
      else expect(total).toBeLessThanOrEqual(101);
      builds.length = 0;
    }).pipe(Effect.provide(labApp(tmpFile())));
  });
}

it.live("T6: one input delivered twice under one key is one step, also when both arrive at once", () =>
  Effect.gen(function* () {
    const notes = (yield* Notes.client)("mine");
    const first = yield* notes.save({ key: "same", text: "once" });
    const second = yield* notes.save({ key: "same", text: "once" });
    expect(second).toEqual(first);
    // the same key with another payload gets the first reply: the key alone is the identity
    expect(yield* notes.save({ key: "same", text: "other words" })).toEqual(first);
    // the key is scoped to the input: `find` under the same key still runs
    expect((yield* notes.find({ key: "same", text: "" })).notes).toEqual([first]);
    // both at once
    const both = yield* Effect.all(
      [Effect.exit(notes.save({ key: "twin", text: "twin" })), Effect.exit(notes.save({ key: "twin", text: "twin" }))],
      { concurrency: 2 },
    );
    console.log("T6 both at once:", JSON.stringify(both));
    expect((yield* notes.find({ key: "f2", text: "" })).notes.map((n) => n.text)).toEqual(["once", "twin"]);
    yield* settle;
    expect(yield* peek("Sink/sink/heard")).toEqual(["once", "twin"]);
  }).pipe(Effect.provide(labApp(tmpFile()))));

it.live("T8: identity is the name. Twice, same name, reordered, in a branch, per key in a loop", () =>
  Effect.gen(function* () {
    const lab = (yield* Lab.client)("lab");
    // one library used twice: two counters
    const one = Sequence.make("one");
    const two = Sequence.make("two");
    steps.set("twice", Effect.gen(function* () {
      return [yield* one.next, yield* one.next, yield* two.next];
    }));
    expect(yield* lab.run({ key: "k1", step: "twice" })).toEqual([1, 2, 1]);
    // the same name made again anywhere, in any order, inside a branch, is the same state
    steps.set("branch", Effect.gen(function* () {
      if ((yield* Sequence.make("two").last) === 1) return yield* Sequence.make("one").next;
      return -1;
    }));
    expect(yield* lab.run({ key: "k2", step: "branch" })).toBe(3);
    // one state per key, made in a loop
    steps.set("loop", Effect.gen(function* () {
      for (const path of ["a.md", "b.md", "a.md"]) {
        yield* state(`seen/${path}`, { schema: Schema.Int, defaultValue: () => 0 }).update((n) => n + 1);
      }
    }));
    yield* lab.run({ key: "k3", step: "loop" });
    expect([yield* peek("Lab/lab/seen/a.md"), yield* peek("Lab/lab/seen/b.md")]).toEqual([2, 1]);
    // two libraries that picked the same bare name share one row: the second one reads the first one's value
    const mine = state("count", { schema: Schema.Int, defaultValue: () => 0 });
    const theirs = state("count", { schema: Schema.Int, defaultValue: () => 100 });
    steps.set("clash", Effect.gen(function* () {
      yield* mine.set(7);
      return yield* theirs.get;
    }));
    expect(yield* lab.run({ key: "k4", step: "clash" })).toBe(7); // not 100: a silent clash
  }).pipe(Effect.provide(labApp(tmpFile()))));

it.live("T9: undo and redo a step that changed two states of two libraries, across a restart", () => {
  const file = tmpFile();
  const ids = Sequence.make("ids");
  const list = state("list", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
  const undo = Undo.make({ name: "t9" }); // skips nothing: the sequence is taken back too
  const add = (text: string) =>
    undo.tracked(Effect.gen(function* () {
      const id = yield* ids.next;
      yield* list.update((all) => [...all, `${id}:${text}`]);
      yield* wrote.say(note(text));
    }));
  steps.set("add-x", add("x"));
  steps.set("add-y", add("y"));
  steps.set("undo", Effect.mapError(undo.undo, (e) => e._tag));
  steps.set("redo", Effect.mapError(undo.redo, (e) => e._tag));
  const look = Effect.all([peek("Lab/lab/list"), peek("Lab/lab/sequence/ids")]);
  const first = Effect.gen(function* () {
    const lab = (yield* Lab.client)("lab");
    yield* lab.run({ key: "1", step: "add-x" });
    yield* lab.run({ key: "2", step: "add-y" });
    expect(yield* look).toEqual([["1:x", "2:y"], 2]);
    expect(yield* lab.run({ key: "3", step: "undo" })).toEqual({ changed: ["sequence/ids", "list"] });
    expect(yield* look).toEqual([["1:x"], 1]);
    expect(yield* lab.run({ key: "4", step: "redo" })).toEqual({ changed: ["sequence/ids", "list"] });
    expect(yield* look).toEqual([["1:x", "2:y"], 2]);
    yield* settle;
  }).pipe(Effect.provide(labApp(file)));
  const second = Effect.gen(function* () {
    const lab = (yield* Lab.client)("lab");
    yield* lab.run({ key: "5", step: "undo" }); // after a restart
    yield* lab.run({ key: "6", step: "undo" }); // twice
    expect(yield* look).toEqual([undefined, undefined]); // back to "never written": the rows are gone
    expect(yield* Effect.flip(lab.run({ key: "7", step: "undo" }))).toBe("NothingToUndo");
    yield* lab.run({ key: "8", step: "redo" });
    expect(yield* look).toEqual([["1:x"], 1]);
    // a new step after an undo drops the redo stack
    yield* lab.run({ key: "9", step: "add-y" });
    expect(yield* Effect.flip(lab.run({ key: "10", step: "redo" }))).toBe("NothingToRedo");
    // the events the undone steps said stay said: the sink heard all of them
    yield* settle;
    expect(yield* peek("Sink/lab-sink/heard")).toEqual(["x", "y", "y"]);
  }).pipe(Effect.provide(labApp(file)));
  return Effect.andThen(first, second);
});

it.live("T9b: Notes with Undo. An undone save does not give its id back, by the program's choice", () =>
  Effect.gen(function* () {
    const notes = (yield* Notes.client)("mine");
    yield* notes.save({ key: "1", text: "keep" });
    yield* notes.save({ key: "2", text: "oops" });
    yield* notes.undo({ key: "3" });
    expect((yield* notes.find({ key: "4", text: "" })).notes.map((n) => n.text)).toEqual(["keep"]);
    expect((yield* notes.save({ key: "5", text: "next" })).id).toBe(3);
    // undo is one atomic step with a key like any other: delivered twice, it undoes once
    yield* notes.undo({ key: "6" });
    yield* notes.undo({ key: "6" });
    expect((yield* notes.find({ key: "7", text: "" })).notes.map((n) => n.text)).toEqual(["keep"]);
  }).pipe(Effect.provide(labApp(tmpFile()))));

it.live("T11: a slow step holds the one SQLite connection when it is a transaction", () =>
  Effect.gen(function* () {
    steps.set("slow", Effect.sleep("600 millis"));
    const lab = (yield* Lab.client)("lab");
    const notes = (yield* Notes.client)("mine");
    yield* notes.save({ key: "warm", text: "warm" });
    const timeOther = (slow: Effect.Effect<unknown, unknown>, key: string) =>
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(slow);
        yield* Effect.sleep("100 millis");
        const started = Date.now();
        yield* notes.save({ key, text: "meanwhile" });
        const took = Date.now() - started;
        yield* Fiber.join(fiber);
        return took;
      });
    const inTransaction = yield* timeOther(lab.run({ key: "s1", step: "slow" }), "n1");
    const free = yield* timeOther(lab.runFree({ key: "s2", step: "slow" }), "n2");
    console.log(`T11: another process's save took ${inTransaction} ms beside a transactional slow step, ${free} ms beside a free one`);
    expect(inTransaction).toBeGreaterThan(400);
    expect(free).toBeLessThan(300);
  }).pipe(Effect.provide(labApp(tmpFile()))));
