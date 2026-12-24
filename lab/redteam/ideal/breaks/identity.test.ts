/** Names: two states with one name, two programs with one id, messages with one id, keys with one key. */
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { it } from "@effect/vitest";
import { Program, State, Step } from "../../../contenders/ideal/kalfa/index.ts";
import * as Sequence from "../../../contenders/ideal/lib/Sequence.ts";
import { Brief } from "../../../contenders/ideal/programs/Brief.ts";
import { Note, Notes, notes } from "../../../contenders/ideal/programs/Notes.ts";
import { breaks, calm, start } from "../kit.ts";

const Nothing = Schema.Struct({});
class Got extends Schema.TaggedClass<Got>()("got", { n: Schema.Int }) {}
const counter = (name: string, initial: number) => {
  const count = State.make(name, { schema: Schema.Int, initial });
  return Program.input({ payload: Nothing, says: [Got] }, function* () {
    return new Got({ n: yield* State.modify(count, (n) => [n, n + 1] as const) });
  });
};
/** Two libraries that both picked "count". Each is used by its own input. */
const Clash = Program.make("clash", { mine: counter("count", 0), theirs: counter("count", 100) });

breaks("I-a: two libraries with one state name are refused, whichever ran before the last restart", () =>
  Effect.gen(function* () {
    const store = new Map();
    yield* (yield* start(Clash, "c", store)).send.mine({});
    // A restart forgets which declaration was seen, so the first one used wins the name, and reads the other's value.
    const exit = yield* Effect.exit((yield* start(Clash, "c", store)).send.theirs({}));
    expect(exit._tag).toBe("Failure");
  }),
);

breaks("I-b: two sequences given one name by copy and paste are refused, whichever ran before the restart", () =>
  Effect.gen(function* () {
    const noteIds = Sequence.make("ids");
    const linkIds = Sequence.make("ids");
    const Two = Program.make("two", {
      note: Program.input({ payload: Nothing, says: [Got] }, function* () {
        return new Got({ n: yield* Sequence.next(noteIds) });
      }),
      link: Program.input({ payload: Nothing, says: [Got] }, function* () {
        return new Got({ n: yield* Sequence.next(linkIds) });
      }),
    });
    const store = new Map();
    const said = yield* (yield* start(Two, "t", store)).send.note({});
    expect(said).toEqual([new Got({ n: 1 })]);
    const exit = yield* Effect.exit((yield* start(Two, "t", store)).send.link({}));
    expect(exit._tag).toBe("Failure"); // it says 2: one counter, and nobody was told
  }),
);

breaks("I-c: a collision is found when the program is made or started, not in the middle of its life", () =>
  Effect.gen(function* () {
    const process = yield* start(Clash, "c", new Map()); // starts well
    yield* process.send.mine({}); // works
    const exit = yield* Effect.exit(process.send.theirs({})); // from now on this input always fails
    expect(exit._tag).toBe("Success");
  }),
);

breaks("I-d: two families whose names and keys run together do not share a state", () =>
  Effect.gen(function* () {
    const told = State.family("told", { schema: Schema.String, initial: "" });
    const toldSrc = State.family("told/src", { schema: Schema.String, initial: "" });
    class Is extends Schema.TaggedClass<Is>()("is", { value: Schema.String }) {}
    const Paths = Program.make("paths", {
      write: Program.input({ payload: Nothing, says: [] }, function* () {
        yield* State.set(told("src/a.ts"), "from told");
      }),
      read: Program.input({ payload: Nothing, says: [Is] }, function* () {
        return new Is({ value: yield* State.get(toldSrc("a.ts")) });
      }),
    });
    const store = new Map();
    yield* (yield* start(Paths, "p", store)).send.write({});
    expect(yield* (yield* start(Paths, "p", store)).send.read({})).toEqual([new Is({ value: "" })]);
  }),
);

breaks("I-e: two libraries that export one input name do not compile, or do not start", () =>
  Effect.gen(function* () {
    const one = { reset: counter("one", 0) };
    const two = { reset: counter("two", 0) };
    const exit = yield* Effect.exit(Effect.flatMap(Effect.sync(() => Program.make("both", { ...one, ...two })), (both) => start(both, "b", new Map())));
    expect(exit._tag).toBe("Failure");
  }),
);

breaks("I-f: another program started by mistake on Notes' journal is refused", () =>
  Effect.gen(function* () {
    const store = new Map();
    yield* (yield* start(Notes, "notes-1", store)).send.save({ text: "tea" });
    const exit = yield* Effect.exit(start(Brief, "notes-1", store));
    expect(exit._tag).toBe("Failure");
  }),
);

breaks("I-g: one message id with a different payload, from a second sender, is not taken for a repeat in silence", () =>
  Effect.gen(function* () {
    const process = yield* start(Notes, "n", new Map());
    yield* process.send.save({ text: "from Ann" }, { id: "1" });
    const said = yield* Effect.exit(process.send.save({ text: "from Bob" }, { id: "1" }));
    const held = yield* process.query(State.get(notes));
    if (said._tag === "Success") expect(held.map((note) => note.text)).toEqual(["from Ann", "from Bob"]);
  }),
);

breaks("I-h: Step.once with one key in a loop asks for each", () =>
  Effect.gen(function* () {
    const got = State.make("got", { schema: Schema.Array(Schema.String), initial: [] });
    const Loop = Program.make("loop", {
      fetch: Program.input({ payload: Schema.Struct({ urls: Schema.Array(Schema.String) }), says: [] }, function* ({ urls }) {
        for (const url of urls) {
          const page = yield* Effect.succeed(`page of ${url}`).pipe(Step.once("fetch", Schema.String));
          yield* State.update(got, (all) => [...all, page]);
        }
      }),
    });
    const process = yield* start(Loop, "l", new Map());
    const exit = yield* Effect.exit(process.send.fetch({ urls: ["a", "b"] }, { id: "m1" }));
    if (exit._tag === "Success") expect(yield* process.query(State.get(got))).toEqual(["page of a", "page of b"]);
  }),
);

breaks("I-i: two Step.once at the same time, over a store that takes a turn to answer", () =>
  Effect.gen(function* () {
    let asked = 0;
    const ask = (key: string) => Effect.sync(() => ++asked).pipe(Step.once(key, Schema.Int));
    const Par = Program.make("par", {
      go: Program.input({ payload: Nothing, says: [] }, function* () {
        yield* Effect.all([ask("a"), ask("b")], { concurrency: "unbounded" });
      }),
    });
    const process = yield* start(Par, "p", new Map(), { weather: { ...calm(), slow: true } });
    expect((yield* Effect.exit(process.send.go({}, { id: "m1" })))._tag).toBe("Success");
  }),
);

breaks("I-j: Step.once called with no message id says that it cannot keep its promise", () =>
  Effect.gen(function* () {
    let asked = 0;
    const Pay = Program.make("pay", {
      pay: Program.input({ payload: Nothing, says: [] }, function* () {
        yield* Effect.sync(() => ++asked).pipe(Step.once("pay", Schema.Int));
      }),
    });
    const process = yield* start(Pay, "p", new Map());
    const exit = yield* Effect.exit(process.send.pay({})); // no id: nothing is recorded, and nothing says so
    expect(exit._tag).toBe("Failure");
  }),
);

breaks("I-k: a fiber that outlives its step cannot write into nowhere", () =>
  Effect.gen(function* () {
    const beats = State.make("beats", { schema: Schema.Int, initial: 0 });
    const outcomes: Array<string> = [];
    const Late = Program.make("late", {
      go: Program.input({ payload: Nothing, says: [] }, function* () {
        yield* Effect.yieldNow.pipe(
          Effect.andThen(Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)))),
          Effect.andThen(State.update(beats, (n) => n + 1)),
          Effect.exit,
          Effect.map((exit) => void outcomes.push(exit._tag)),
          Effect.forkDetach,
        );
      }),
    });
    const process = yield* start(Late, "l", new Map());
    yield* process.send.go({});
    yield* Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
    // The write "succeeded". Either it is there, or the writer was told it is not.
    const kept = yield* process.query(State.get(beats));
    expect(outcomes[0] === "Failure" || kept === 1).toBe(true);
  }),
);

breaks("I-l: a handler that changes a mutable value in place, then fails, leaves nothing behind", () =>
  Effect.gen(function* () {
    class No extends Schema.TaggedError<No>()("No", {}) {}
    const list = State.make("list", { schema: Schema.mutable(Schema.Array(Schema.Int)), initial: [] });
    const Mut = Program.make("mut", {
      set: Program.input({ payload: Nothing, says: [] }, function* () {
        yield* State.set(list, [1]);
      }),
      go: Program.input({ payload: Nothing, says: [] }, function* () {
        (yield* State.get(list)).push(2); // compiles, since the schema says the value is mutable
        return yield* new No();
      }),
    });
    const process = yield* start(Mut, "m", new Map());
    yield* process.send.set({});
    yield* process.query(State.get(list));
    yield* Effect.exit(process.send.go({}));
    expect(yield* process.query(State.get(list))).toEqual([1]);
  }),
);

breaks("I-m: a spread copy of a Note (`{ ...note, archived: true }`) that compiles can also be saved", () =>
  Effect.gen(function* () {
    const Plain = Program.make("notes", {
      ...Notes.inputs,
      archiveAll: Program.input({ payload: Nothing, says: [] }, function* () {
        yield* State.update(notes, (all) => all.map((note): Note => ({ ...note, archived: true })));
      }),
    });
    const process = yield* start(Plain, "n", new Map());
    yield* process.send.save({ text: "tea" });
    expect((yield* Effect.exit(process.send.archiveAll({})))._tag).toBe("Success");
  }),
);

breaks("I-n: after one refused append, `history` still tells what the process has said", () =>
  Effect.gen(function* () {
    const weather = calm();
    const process = yield* start(Notes, "n", new Map(), { weather });
    yield* process.send.save({ text: "tea" });
    weather.refuse = () => true;
    yield* Effect.exit(process.send.save({ text: "milk" }));
    expect((yield* process.history).length).toBe(1);
  }),
);

it.effect("deadlocks: a handler that sends to its own process never returns", () =>
  Effect.gen(function* () {
    let self: { readonly send: { readonly inner: (payload: {}) => Effect.Effect<unknown, unknown> } } | undefined;
    const Loop = Program.make("self", {
      inner: Program.input({ payload: Nothing, says: [] }, function* () {}),
      outer: Program.input({ payload: Nothing, says: [] }, function* () {
        yield* self!.send.inner({});
      }),
    });
    const process = yield* start(Loop, "s", new Map());
    self = process as typeof self;
    let done = false;
    yield* Effect.forkChild(Effect.exit(process.send.outer({})).pipe(Effect.map(() => (done = true))));
    yield* Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 200)));
    expect(done).toBe(false);
  }),
);
