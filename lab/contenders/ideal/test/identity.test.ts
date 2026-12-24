/** T8: identity. A state is its name, and nothing about order or position. */
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { Process, Program, State } from "../kalfa/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import { start } from "./kit.ts";

const Nothing = Schema.Struct({});
class Got extends Schema.TaggedClass<Got>()("got", { values: Schema.Array(Schema.Unknown) }) {}

it.effect("T8 one library used twice in one program keeps two counters", () =>
  Effect.gen(function* () {
    const noteIds = Sequence.make("note-ids");
    const changeIds = Sequence.make("change-ids");
    const Two = Program.make("two", {
      note: Program.input({ payload: Nothing, says: [Got] }, function* () {
        return new Got({ values: [yield* Sequence.next(noteIds)] });
      }),
      both: Program.input({ payload: Nothing, says: [Got] }, function* () {
        return new Got({ values: [yield* Sequence.next(noteIds), yield* Sequence.next(changeIds)] });
      }),
    });
    const store = new Map();
    const first = yield* start(Two, "two-1", store);
    yield* first.send.note({});
    yield* first.send.note({});
    expect(yield* first.send.both({})).toEqual([new Got({ values: [3, 1] })]);
    const second = yield* start(Two, "two-1", store);
    expect(yield* second.send.both({})).toEqual([new Got({ values: [4, 2] })]);
  }),
);

it.effect("T8 two libraries that picked the same state name fail loudly on first use, and nothing is written", () =>
  Effect.gen(function* () {
    const mine = State.make("count", { schema: Schema.Int, initial: 0 });
    const theirs = State.make("count", { schema: Schema.Int, initial: 100 });
    const Clash = Program.make("clash", {
      bump: Program.input({ payload: Nothing, says: [] }, function* () {
        yield* State.update(mine, (n) => n + 1);
        yield* State.update(theirs, (n) => n + 1);
      }),
    });
    const process = yield* start(Clash, "clash-1", new Map());
    const error = yield* Effect.flip(process.send.bump({}));
    expect(error).toBeInstanceOf(Process.StateError);
    expect(error.message).toBe(
      'two states are named "count". Declare a state once and share it, give each instance its own name, or use State.family for one state per key.',
    );
    expect(yield* process.history).toEqual([]);
  }),
);

it.effect("T8 the same sequence name made twice is the same mistake, and is caught the same way", () =>
  Effect.gen(function* () {
    const one = Sequence.make("ids");
    const two = Sequence.make("ids");
    const Twice = Program.make("twice", {
      both: Program.input({ payload: Nothing, says: [] }, function* () {
        yield* Sequence.next(one);
        yield* Sequence.next(two);
      }),
    });
    const process = yield* start(Twice, "twice-1", new Map());
    expect((yield* Effect.flip(process.send.both({})))._tag).toBe("StateError");
  }),
);

it.effect("T8 declarations and reads reordered between two runs read the same values", () =>
  Effect.gen(function* () {
    const store = new Map();
    const before = () => {
      const a = State.make("a", { schema: Schema.String, initial: "" });
      const b = State.make("b", { schema: Schema.String, initial: "" });
      return Program.make("order", {
        write: Program.input({ payload: Nothing, says: [] }, function* () {
          yield* State.set(a, "value of a");
          yield* State.set(b, "value of b");
        }),
        read: Program.input({ payload: Nothing, says: [Got] }, function* () {
          return new Got({ values: [yield* State.get(a), yield* State.get(b)] });
        }),
      });
    };
    const after = () => {
      const extra = State.make("extra", { schema: Schema.Int, initial: 7 });
      const b = State.make("b", { schema: Schema.String, initial: "" });
      const a = State.make("a", { schema: Schema.String, initial: "" });
      return Program.make("order", {
        read: Program.input({ payload: Nothing, says: [Got] }, function* () {
          const second = yield* State.get(b);
          yield* State.get(extra);
          return new Got({ values: [yield* State.get(a), second] });
        }),
      });
    };
    yield* (yield* start(before(), "order-1", store)).send.write({});
    expect(yield* (yield* start(after(), "order-1", store)).send.read({})).toEqual([
      new Got({ values: ["value of a", "value of b"] }),
    ]);
  }),
);

it.effect("T8 a state used only inside a branch, and a state per key made in a loop", () =>
  Effect.gen(function* () {
    const rare = State.make("rare", { schema: Schema.Int, initial: 0 });
    const told = State.family("told", { schema: Schema.String, initial: "never" });
    const Paths = Program.make("paths", {
      tell: Program.input(
        { payload: Schema.Struct({ paths: Schema.Array(Schema.String), change: Schema.String }), says: [] },
        function* ({ paths, change }) {
          if (paths.length > 2) yield* State.update(rare, (n) => n + 1);
          for (const path of paths) yield* State.set(told(path), change);
        },
      ),
      read: Program.input({ payload: Schema.Struct({ path: Schema.String }), says: [Got] }, function* ({ path }) {
        return new Got({ values: [yield* State.get(told(path)), yield* State.get(rare)] });
      }),
    });
    const store = new Map();
    const first = yield* start(Paths, "paths-1", store);
    yield* first.send.tell({ paths: ["a", "b"], change: "c1" });
    yield* first.send.tell({ paths: ["b", "c", "d"], change: "c2" });
    const second = yield* start(Paths, "paths-1", store);
    expect(yield* second.send.read({ path: "a" })).toEqual([new Got({ values: ["c1", 1] })]);
    expect(yield* second.send.read({ path: "b" })).toEqual([new Got({ values: ["c2", 1] })]);
    expect(yield* second.send.read({ path: "z" })).toEqual([new Got({ values: ["never", 1] })]);
    expect((yield* second.history).at(1)?.writes.map((write) => write.state)).toEqual(["rare", "told/b", "told/c", "told/d"]);
  }),
);

it.effect("T8 the footgun: State.make inside a handler makes a new declaration each time, and the step fails", () =>
  Effect.gen(function* () {
    const Inline = Program.make("inline", {
      tell: Program.input({ payload: Schema.Struct({ path: Schema.String }), says: [] }, function* ({ path }) {
        yield* State.set(State.make(`told/${path}`, { schema: Schema.String, initial: "" }), "c1");
        yield* State.get(State.make(`told/${path}`, { schema: Schema.String, initial: "" }));
      }),
    });
    const process = yield* start(Inline, "inline-1", new Map());
    expect((yield* Effect.flip(process.send.tell({ path: "a" }))).message).toContain("use State.family");
  }),
);
