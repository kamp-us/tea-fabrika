import { it } from "@effect/vitest";
import { Cause, Deferred, Effect, Exit, Schema } from "effect";
import { expect } from "vitest";

import { Process, Program, State, Store } from "../kernel/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import { notes, NotesLive } from "../programs/notes.ts";
import { a, b, Gate, gateOpen, PairLive, ticks } from "./programs.ts";
import { life } from "./support.ts";

it.effect("T4 100 saves at once give 100 notes with 100 ids, and two processes do not share notes", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const one = yield* Process.make(NotesLive, "notes-1");
        const two = yield* Process.make(NotesLive, "notes-2");
        yield* two.call("save", { text: "mine" });
        yield* Effect.forEach(Array.from({ length: 100 }, (_, n) => n), (n) => one.call("save", { text: `note ${n}` }), {
          concurrency: "unbounded",
        });
        const saved = yield* one.read(notes);
        expect(saved).toHaveLength(100);
        expect(new Set(saved.map((note) => note.id)).size).toBe(100);
        expect(Math.max(...saved.map((note) => note.id))).toBe(100);
        expect((yield* two.read(notes)).map((note) => note.text)).toEqual(["mine"]);
      }),
    );
  }),
);

it.effect("T4 a library's own fiber writes a state while steps run, and no write is lost", () =>
  Effect.gen(function* () {
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* Effect.provideService(Process.make(PairLive, "pair-1"), Gate, gateOpen);
        yield* Effect.forEach(Array.from({ length: 100 }), () => process.call("both", { end: "well" }), {
          concurrency: "unbounded",
        });
        let seen = 0;
        while (seen < 50) {
          seen = yield* process.read(ticks);
          yield* Effect.yieldNow;
        }
        expect(yield* process.read(Effect.all([a, b, ticks]))).toEqual([100, 100, 50]);
      }),
    );
  }),
);

it.effect("T11 a slow step: the process keeps taking inputs into its log, and runs them after", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    const reached = yield* Deferred.make<void>();
    const open = yield* Deferred.make<void>();
    const gate = Gate.of({
      at: (at) => (at === "between" ? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(open)) : Effect.void),
    });
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Effect.provideService(Process.make(PairLive, "pair-1"), Gate, gate);
        yield* process.send("both", { end: "well" }, { id: "slow" });
        yield* Deferred.await(reached);
        yield* process.send("quick", {}, { id: "quick" }); // taken: it is in the log
        for (let n = 0; n < 20; n++) yield* Effect.yieldNow;
        expect((disk.get("pair-1") ?? []).some((line) => line.includes('"id":"quick"'))).toBe(true);
        expect(yield* process.read(a)).toBe(0); // not run: one step at a time, and the slow one is not saved yet
        yield* Deferred.succeed(open, undefined);
        yield* process.call("quick", {}, { id: "quick" });
        expect(yield* process.read(Effect.all([a, b]))).toEqual([101, 1]);
      }),
    );
  }),
);

const count = State.make("lib/count", { schema: Schema.Int, defaultValue: () => 0 });
const clash = State.make("lib/count", { schema: Schema.String, defaultValue: () => "" });
const keyed = State.family("keyed", { schema: Schema.Int, defaultValue: () => 0 });
const rare = State.make("rare", { schema: Schema.Int, defaultValue: () => 0 });
const one = Sequence.make("one");
const two = Sequence.make("two");
const Identity = Program.make("identity", {
  inputs: {
    twice: Schema.Struct({}),
    clash: Schema.Struct({}),
    loop: Schema.Struct({ keys: Schema.Array(Schema.String) }),
    branch: Schema.Struct({ rare: Schema.Boolean }),
  },
  events: { ids: Schema.Array(Schema.Int) },
});
const IdentityLive = Program.implement(Identity, {
  inputs: {
    twice: Effect.fnUntraced(function* () {
      yield* Identity.say("ids", [yield* one.next, yield* one.next, yield* two.next]);
    }),
    clash: () => Effect.andThen(count.set(1), clash.set("x")),
    loop: Effect.fnUntraced(function* ({ keys }) {
      for (const key of keys) {
        yield* keyed(key).update((n) => n + 1);
        // A state declared right here, in the loop, is the same state as long as its name and shape are the same.
        yield* State.make(`inline/${key}`, { schema: Schema.Int, defaultValue: () => 0 }).update((n) => n + 1);
      }
    }),
    branch: ({ rare: yes }) => (yes ? rare.update((n) => n + 1) : Effect.void),
  },
});
// The same program after a refactor: declarations in another order, handlers in another order, new objects.
const rare2 = State.make("rare", { schema: Schema.Int, defaultValue: () => 0 });
const two2 = Sequence.make("two");
const one2 = Sequence.make("one");

it.effect("T8 one library twice, a state in a branch, a state per key in a loop, declarations reordered", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(IdentityLive, "id-1");
        expect(yield* process.call("twice", {})).toEqual([{ name: "ids", payload: [1, 2, 1] }]);
        yield* process.call("branch", { rare: false });
        yield* process.call("loop", { keys: ["a/b", "c"] });
        yield* process.call("loop", { keys: ["c"] });
        yield* process.call("branch", { rare: true });
        expect(yield* process.read(Effect.all([keyed("a/b"), keyed("c"), rare]))).toEqual([1, 2, 1]);
      }),
    );
    const stored = (disk.get("id-1") ?? []).flatMap((line) => Object.keys(JSON.parse(line).writes ?? {}));
    expect([...new Set(stored)].sort()).toEqual(
      ["inline/a/b", "inline/c", "keyed/a%2Fb", "keyed/c", "one/next", "rare", "two/next"].sort(),
    );
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(IdentityLive, "id-1");
        expect(yield* process.read(Effect.all([rare2, two2.state, one2.state]))).toEqual([1, 2, 3]);
      }),
    );
  }),
);

it.effect("T8 counterexample: two libraries that picked one name and one shape share the value, silently", () =>
  Effect.gen(function* () {
    const mine = State.make("shared/count", { schema: Schema.Int, defaultValue: () => 0 });
    const theirs = State.make("shared/count", { schema: Schema.Int, defaultValue: () => 0 });
    const Both = Program.make("both", { inputs: { go: Schema.Struct({}) }, events: {} });
    const BothLive = Program.implement(Both, {
      inputs: { go: () => Effect.andThen(mine.update((n) => n + 1), theirs.update((n) => n + 10)) },
    });
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* Process.make(BothLive, "both-1");
        yield* process.call("go", {});
        expect(yield* process.read(Effect.all([mine, theirs]))).toEqual([11, 11]);
      }),
    );
  }),
);

it.effect("T8 two declarations with one name and different shapes stop the step, and nothing is saved", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    const exit = yield* life(
      disk,
      Effect.flatMap(Process.make(IdentityLive, "id-1"), (process) => Effect.exit(process.call("clash", {}))),
    );
    const down = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
    expect(down).toBeInstanceOf(Process.Down);
    expect((down as Process.Down).cause).toBeInstanceOf(State.Duplicate);
    expect((disk.get("id-1") ?? []).filter((line) => line.includes('"step"'))).toEqual([]);
  }),
);

it.effect("T4 two runners of one process: every input is taken once, no write is lost, and the loser's step does not count", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    const reached = yield* Deferred.make<void>();
    const open = yield* Deferred.make<void>();
    const parked = Gate.of({
      at: (at) => (at === "between" ? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(open)) : Effect.void),
    });
    yield* life(
      disk,
      Effect.gen(function* () {
        // The first runner is stuck inside the step, as a machine that froze. A second runner takes over the process.
        const frozen = yield* Effect.provideService(Process.make(PairLive, "pair-1"), Gate, parked);
        yield* frozen.send("both", { end: "well" }, { id: "m1" });
        yield* Deferred.await(reached);
        const second = yield* Effect.provideService(Process.make(PairLive, "pair-1"), Gate, gateOpen);
        expect(yield* second.call("both", { end: "well" }, { id: "m1" })).toEqual([{ name: "wrote", payload: { a: 1, b: 1 } }]);
        // The frozen one wakes up and saves its step. Every reader of the log drops it.
        yield* Deferred.succeed(open, undefined);
        yield* Effect.forEach(Array.from({ length: 50 }, (_, n) => n), (n) => (n % 2 ? frozen : second).call("both", { end: "well" }), {
          concurrency: "unbounded",
        });
        let seen = 0;
        while (seen < 100) {
          seen = yield* frozen.read(ticks);
          yield* Effect.yieldNow;
        }
        for (const process of [frozen, second]) {
          expect(yield* process.read(Effect.all([a, b, ticks]))).toEqual([51, 51, 100]);
          expect(yield* process.events).toHaveLength(51);
        }
      }),
    );
    const steps = (disk.get("pair-1") ?? []).map((line) => JSON.parse(line)).filter((record) => record._tag === "step");
    expect(steps.filter((record) => record.input === "m1")).toHaveLength(2); // both saved it, one counts
  }),
);
