/** What the candidate changes in "ideal", one test for each change, and the two program faults the red teams found. */
import { Duration, Effect, Fiber, Layer, Schema } from "effect";
import { expect, it } from "vitest";
import { Journal, Process, Program, State, Step } from "../kalfa/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";
import { Brief } from "../programs/Brief.ts";
import { Notes, noteIds, notes } from "../programs/Notes.ts";
import * as Watch from "../programs/Watch.ts";

const run = <A>(effect: Effect.Effect<A, any, any>) => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, any>);
const start = <const Ins extends Program.Inputs>(program: Program.Program<Ins>, id: string, store: Journal.MemoryStore, wrap = (j: Journal.Journal["Service"]) => j) =>
  Process.make(program, { id }).pipe(Effect.provideService(Journal.Journal, wrap(Journal.makeMemory(store))));
const tags = (process: Process.Any) => Effect.map(process.history, (steps) => steps.flatMap((step) => step.events.map((event: any) => event._tag)));
const quiet = Effect.sleep(60);

class Said extends Schema.TaggedClass<Said>()("said", { n: Schema.Int }) {}
const heard = State.make("heard", { schema: Schema.Array(Schema.Int), defaultValue: () => [] });
const Speaker = Program.make("speaker", {
  states: [],
  inputs: {
    speak: Program.input({ payload: { n: Schema.Int }, says: [Said] }, function* ({ n }) {
      yield* Program.say(new Said({ n }));
    }),
  },
});
const listener = (first: Effect.Effect<void> = Effect.void) =>
  Program.make("listener", {
    states: [heard],
    inputs: {
      hear: Program.input({ payload: Said, says: [] }, function* ({ n }) {
        yield* first;
        yield* State.update(heard, (all) => [...all, n]);
      }),
    },
  });

it("undo gives no id out twice, and nobody had to say so in Notes", () =>
  run(
    Effect.gen(function* () {
      const p = yield* start(Notes, "n", new Map());
      yield* p.send.save({ text: "one" });
      yield* p.send.undo({});
      const [saved] = yield* p.send.save({ text: "two" });
      expect(saved).toMatchObject({ note: { id: 2 } });
      yield* p.send.undo({});
      yield* p.send.undo({});
      expect(yield* p.query(State.get(notes))).toEqual([]);
      yield* p.send.redo({});
      expect(yield* tags(p)).toEqual(["saved", "undone", "saved", "undone", "nothing-to-undo", "redone"]);
      expect(yield* p.query(State.get(notes))).toMatchObject([{ text: "two" }]);
      yield* p.send.save({ text: "three" }); // a new step makes the old redo list stale
      yield* p.send.undo({});
      yield* p.send.redo({});
      yield* p.send.redo({});
      expect((yield* tags(p)).slice(-3)).toEqual(["undone", "redone", "nothing-to-redo"]);
    }),
  ));

it("undo reaches past a restart and a search, and leaves the id counter", () =>
  run(
    Effect.gen(function* () {
      const store: Journal.MemoryStore = new Map();
      yield* Effect.flatMap(start(Notes, "n", store), (p) => p.send.save({ text: "one" }));
      const p = yield* start(Notes, "n", store);
      yield* p.send.find({ text: "" });
      yield* p.send.undo({});
      expect(yield* p.query(State.get(notes))).toEqual([]);
      expect(yield* p.query(State.get(noteIds))).toBe(2);
    }),
  ));

it("a renamed state that nobody declared stops the start, and says what to write", () =>
  run(
    Effect.gen(function* () {
      const store: Journal.MemoryStore = new Map();
      yield* Effect.flatMap(start(Notes, "n", store), (p) => p.send.save({ text: "one" }));
      const program = (options: { renamedFrom?: ReadonlyArray<string>; retired?: ReadonlyArray<string> }) => {
        const cards = State.make("cards", { schema: notes.schema, defaultValue: () => [], ...(options.renamedFrom && { renamedFrom: options.renamedFrom }) });
        return {
          cards,
          program: Program.make("notes", { states: [cards, noteIds], with: [Undo.library], inputs: {}, ...(options.retired && { retired: options.retired }) }),
        };
      };
      const error = yield* Effect.flip(start(program({}).program, "n", store));
      expect(error.message).toContain(`renamedFrom: ["notes"]`);
      const named = program({ renamedFrom: ["notes"] });
      expect(yield* Effect.flatMap(start(named.program, "n", store), (p) => p.query(State.get(named.cards)))).toHaveLength(1);
      const gone = program({ retired: ["notes"] });
      expect(yield* Effect.flatMap(start(gone.program, "n", store), (p) => p.query(State.get(gone.cards)))).toEqual([]);
    }),
  ));

it("two libraries with one input name, or one state name, are refused when the program is made", () => {
  expect(() => Program.make("x", { states: [], with: [Undo.library], inputs: { undo: Notes.inputs.find } as any })).toThrow(`two inputs named "undo"`);
  expect(() => Program.make("x", { states: [Sequence.make("ids"), Sequence.make("ids")], inputs: {} })).toThrow(`two states named "Sequence/ids"`);
});

it("an event waits out an append whose answer was lost, and still arrives once", () =>
  run(
    Effect.gen(function* () {
      const store: Journal.MemoryStore = new Map();
      let lose = false;
      const flaky = (real: Journal.Journal["Service"]) =>
        Journal.Journal.of({
          read: real.read,
          append: (process, seq, line) =>
            Effect.flatMap(real.append(process, seq, line), () => {
              if (!lose || !line.includes(`"step"`)) return Effect.void;
              lose = false;
              return Effect.fail(new Journal.JournalError({ reason: "unavailable", message: "timeout" }));
            }),
        });
      const from = yield* start(Speaker, "s", store, flaky);
      const to = yield* start(listener(), "l", store);
      yield* Process.connect(from, to, { said: "hear" });
      yield* from.send.speak({ n: 1 }, { id: "1" });
      lose = true;
      yield* Effect.flip(from.send.speak({ n: 2 }, { id: "2" }));
      yield* from.send.speak({ n: 2 }, { id: "2" });
      yield* from.send.speak({ n: 3 }, { id: "3" });
      yield* quiet;
      expect(yield* to.query(State.get(heard))).toEqual([1, 2, 3]);
    }),
  ));

it("a receiver that dies on a message gets it again, in order", () =>
  run(
    Effect.gen(function* () {
      const store: Journal.MemoryStore = new Map();
      let left = 2;
      const from = yield* start(Speaker, "s", store);
      const to = yield* start(listener(Effect.suspend(() => (left-- > 0 ? Effect.die("bug") : Effect.void))), "l", store);
      yield* Process.connect(from, to, { said: "hear" });
      yield* from.send.speak({ n: 1 });
      yield* from.send.speak({ n: 2 });
      yield* Effect.sleep(600);
      expect(yield* to.query(State.get(heard))).toEqual([1, 2]);
    }),
  ));

it("Step.once holds for a message from a connection too", () =>
  run(
    Effect.gen(function* () {
      const store: Journal.MemoryStore = new Map();
      let paid = 0;
      let boom = true;
      const pay = Effect.sync(() => ++paid).pipe(Step.once("pay", Schema.Int));
      const payer = Program.make("payer", {
        states: [heard],
        inputs: {
          hear: Program.input({ payload: Said, says: [] }, function* () {
            const receipt = yield* pay;
            if (boom) yield* Effect.sync(() => ((boom = false), undefined)).pipe(Effect.andThen(Effect.die("after paying")));
            yield* State.update(heard, (all) => [...all, receipt]);
          }),
        },
      });
      const from = yield* start(Speaker, "s", store);
      const to = yield* start(payer, "p", store);
      yield* Process.connect(from, to, { said: "hear" });
      yield* from.send.speak({ n: 7 });
      yield* Effect.sleep(400);
      expect(yield* to.query(State.get(heard))).toEqual([1]);
      expect(paid).toBe(1);
    }),
  ));

it("an idle poll writes nothing, and a change is told once also when it leaves and comes back", () =>
  run(
    Effect.gen(function* () {
      const store: Journal.MemoryStore = new Map();
      const change = new Watch.Change({ path: "a.ts", change: "x" });
      let list = [change];
      const layer = Layer.succeed(Watch.Worktree, Watch.Worktree.of({ changes: () => Effect.sync(() => list) }));
      const every = (duration: Duration.Input) => Watch.make({ folder: "repo", every: Duration.fromInputUnsafe(duration) });
      const slow = yield* start(every("1 hour"), "w", store).pipe(Effect.provide(layer));
      yield* slow.send.poll({});
      const lines = store.get("w")!.length;
      for (let i = 0; i < 50; i++) yield* slow.send.poll({});
      expect(store.get("w")!.length).toBe(lines);
      const fast = yield* start(every(0), "f", store).pipe(Effect.provide(layer));
      for (const now of [[change], [], [change]]) {
        list = now;
        yield* fast.send.poll({});
      }
      expect(yield* tags(fast)).toEqual(["changed"]);
    }),
  ));

it("Brief keeps the full list when it hears a search", () =>
  run(
    Effect.gen(function* () {
      const store: Journal.MemoryStore = new Map();
      const from = yield* start(Notes, "n", store);
      const brief = yield* start(Brief, "b", store);
      yield* Process.connect(from, brief, { found: "heard" });
      yield* from.send.save({ text: "about a.ts" });
      yield* from.send.find({ text: "" });
      yield* from.send.find({ text: "nothing like it" });
      yield* quiet;
      expect(yield* brief.send.changed(new Watch.Changed({ path: "a.ts", change: "x" }))).toMatchObject([{ _tag: "matched" }]);
      expect(yield* brief.send.changed(new Watch.Changed({ path: "a.ts", change: "x" }))).toMatchObject([{ _tag: "repeated" }]);
    }),
  ));

it("an accepted input runs in the order it came, also after the process went away in its middle", () =>
  run(
    Effect.gen(function* () {
      const store: Journal.MemoryStore = new Map();
      const stuck = yield* start(listener(Effect.never), "l", store);
      const fiber = yield* Effect.forkChild(stuck.send.hear(new Said({ n: 1 }), { id: "1" }));
      yield* Effect.sleep(20);
      yield* Fiber.interrupt(fiber);
      const next = yield* start(listener(), "l", store);
      yield* next.send.hear(new Said({ n: 2 }), { id: "2" });
      expect(yield* next.query(State.get(heard))).toEqual([1, 2]);
      expect(yield* next.send.hear(new Said({ n: 1 }), { id: "1" })).toEqual([]);
      expect(yield* next.query(State.get(heard))).toEqual([1, 2]);
    }),
  ));
