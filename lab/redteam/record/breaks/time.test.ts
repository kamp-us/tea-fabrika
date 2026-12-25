/** Outside work, timers, undo's memory, and what grows. Each test passes while the failure is there. */
import { it } from "@effect/vitest";
import { Effect, Logger, Schema } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import * as Every from "../../../candidates/record/lib/Every.ts";
import * as Undo from "../../../candidates/record/lib/Undo.ts";
import { WatchImpl, Worktree } from "../../../candidates/record/programs/Watch.ts";
import { Command, Connection, Process, Program } from "../../../candidates/record/program/index.ts";
import { Journal, State, Store } from "../../../candidates/record/state/index.ts";
import { life, quiet } from "../kit.ts";

const silent = Effect.provide(Logger.layer([]));
const pass = (times: number, step: "10 seconds" | "1 minute" = "10 seconds") => Effect.forEach(Array.from({ length: times }), () => Effect.andThen(TestClock.adjust(step), quiet), { discard: true });
const texts = State.make("texts", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const n = { n: Schema.Int };

it.effect("C1: one request whose work always dies holds up every later request of that command, for good, over restarts", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const done: Array<number> = [];
    const work = Command.make("work", { payload: n, success: Schema.Void, run: ({ n }) => Effect.sync(() => { if (n === 1) throw new TypeError("a bug on this one"); done.push(n); }), onSuccess: () => Effect.succeed([]) });
    const impl = Program.implement(Program.make("p", { inputs: { go: n } }), { uses: [work], handlers: { go: (p) => Effect.as(Command.request(work, p), []) } });
    yield* life(disk, Effect.gen(function* () {
      const p = yield* Process.make(impl, { id: "p" });
      for (const n of [1, 2, 3]) yield* p.send("go", { n });
      yield* pass(60, "1 minute");
    }));
    yield* life(disk, Effect.gen(function* () {
      const p = yield* Process.make(impl, { id: "p" });
      yield* pass(60, "1 minute");
      expect([done, (yield* p.waiting).length]).toEqual([[], 3]);
    }));
  }).pipe(silent));

it.effect("C2: a saved answer that new code cannot read is not refused at the start: the process opens, and the answer and its queue are stuck", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    let asked = 0;
    const make = (success: Schema.Codec<any, any>, broken: boolean) => {
      const work = Command.make("work", { payload: {}, success, run: () => Effect.sync(() => (asked++, "receipt")), onSuccess: () => Effect.suspend(() => { if (broken) throw new TypeError("a bug"); return Effect.succeed([]); }) });
      return Program.implement(Program.make("p", { inputs: { go: {} } }), { uses: [work], handlers: { go: () => Effect.as(Command.request(work, {}), []) } });
    };
    yield* life(disk, Effect.gen(function* () {
      yield* (yield* Process.make(make(Schema.String, true), { id: "p" })).send("go", {});
      yield* quiet;
    }));
    yield* life(disk, Effect.gen(function* () {
      const p = yield* Process.make(make(Schema.Struct({ receipt: Schema.String }), false), { id: "p" }); // not `Refused`
      yield* p.send("go", {});
      yield* pass(60, "1 minute");
      expect([asked, yield* p.waiting]).toEqual([1, ["work", "work"]]);
    }));
  }).pipe(silent));

const Doc = Program.make("doc", { inputs: { set: { text: Schema.String }, look: {} } }).pipe(Program.include(Undo.Protocol));
it.effect("C3: an answer that lands after its input was undone can never be undone: the next undo goes past it", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const undo = Undo.make("doc");
    const add = (text: string) => Effect.as(State.update(texts, (all) => [...all, text]), []);
    const look = Command.make("look", { payload: {}, success: Schema.String, run: () => Effect.as(Effect.sleep("10 seconds"), "answer"), onSuccess: add });
    const impl = Program.implement(Doc, { uses: [texts, undo, look], handlers: { set: ({ text }) => add(text), look: () => Effect.andThen(Command.request(look, {}), add("asked")), ...undo.handlers } });
    const p = yield* Process.make(impl, { id: "d" });
    yield* p.send("set", { text: "one" });
    yield* p.send("look", {});
    yield* p.send("undo", {});
    yield* pass(1);
    expect(yield* p.query(State.get(texts))).toEqual(["one", "answer"]);
    const said = (yield* p.send("undo", {})) as ReadonlyArray<any>;
    console.log("C3", JSON.stringify(said));
    expect(said[0]).toMatchObject({ _tag: "cannot-undo", input: "set" });
    expect((yield* p.send("undo", {}))[0]).toMatchObject({ _tag: "nothing-to-undo" });
    expect(yield* p.query(State.get(texts))).toEqual(["one", "answer"]);
  })));

it.effect.fails("closed at e330e90, C4: at the edge of undo's memory, one undo takes back half of an input and says `undone`", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const undo = Undo.make("doc");
    const [busy, got, other] = [State.make("busy", { schema: Schema.Boolean }), State.make("got", { schema: Schema.String }), State.make("other", { schema: Schema.Int }).annotate(State.ForwardOnly, true)];
    const look = Command.make("look", { payload: {}, success: Schema.String, run: () => Effect.as(Effect.sleep("1 minute"), "answer"), onSuccess: (text) => Effect.as(State.set(got, text), []) });
    const impl = Program.implement(Doc, {
      uses: [busy, got, other, undo, look],
      handlers: { set: ({ text }) => Effect.as(State.set(other, text.length), []), look: () => Effect.as(Effect.andThen(Command.request(look, {}), State.set(busy, true)), []), ...undo.handlers },
    });
    const p = yield* Process.make(impl, { id: "d", remember: 10 }); // 1,000 when left out
    yield* p.send("look", {});
    for (let n = 1; n <= 10; n++) yield* p.send("set", { text: "x".repeat(n) });
    yield* pass(1, "1 minute");
    expect(yield* p.send("undo", {})).toMatchObject([{ _tag: "undone", input: "look" }]); // the command and the input have one name here
    expect(yield* p.query(Effect.all([State.get(busy), State.get(got)]))).toEqual([true, undefined]);
  })));

it.effect("C5: an idle `Every` writes records at every tick, and they push a person's change out of undo's memory", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const undo = Undo.make("doc");
    const beat = Every.make("beat", "10 seconds", Effect.succeed([]));
    const impl = Program.implement(Doc, { uses: [texts, undo, beat], handlers: { set: ({ text }) => Effect.as(State.set(texts, [text]), []), look: () => Effect.succeed([]), ...undo.handlers } });
    const p = yield* Process.make(impl, { id: "d", remember: 100 }); // a tenth of the default, so a tenth of the time
    yield* quiet;
    yield* p.send("set", { text: "one" });
    const before = p.journal.head();
    yield* pass(10);
    expect(p.journal.head() - before).toBe(10); // nothing changed, nothing was said, ten records
    yield* pass(95);
    expect(yield* p.send("undo", {})).toMatchObject([{ _tag: "nothing-to-undo" }]); // after 18 minutes: with the default, 2 h 47 min
    expect(yield* p.query(State.get(texts))).toEqual(["one"]);
  })), 60_000);

it.effect("C6: the benchmark's own Watch, on a folder where nothing ever changes: records and bytes for each idle poll", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    yield* life(disk, Effect.gen(function* () {
      const p = yield* Process.make(WatchImpl({ folder: "repo", every: "10 seconds" }), { id: "watch" });
      yield* pass(2);
      const before = p.journal.head();
      yield* pass(20);
      const texts = disk.records.get("watch")!.texts.slice(before);
      const bytes = texts.reduce((sum, text) => sum + text.length, 0) / 20;
      console.log(`C6 an idle poll: ${texts.length / 20} records, ${Math.round(bytes)} bytes; a year at 10 s: ${(texts.length / 20) * 3_153_600} records, ${((bytes * 3_153_600) / 1e9).toFixed(1)} GB`);
      expect(texts.length).toBe(40);
    })).pipe(Effect.provideService(Worktree, Worktree.of({ changes: () => Effect.succeed([]) })));
  }));

it.effect("G1: a member that was removed stays in memory and in each snapshot for ever: a family used as a queue only grows", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const queue = State.family("queue", { key: Schema.Int, schema: Schema.String });
    yield* life(disk, Effect.gen(function* () {
      const j = yield* Journal.open("j", { states: [queue], settings: { snapshotEvery: 2000 } });
      for (let n = 0; n < 1000; n++) {
        yield* j.step(State.set(queue(n), "work"));
        yield* j.step(State.remove(queue(n)));
      }
      expect(yield* j.query(State.entries(queue))).toEqual([]);
    }));
    expect(JSON.parse(disk.snapshots.get("j")!).cells.length).toBe(1000);
  }));

it.effect("G2: a connection with one route that never fired reads the sender's whole journal again at each start", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    class A extends Schema.TaggedClass<A>()("a", n) {}
    class B extends Schema.TaggedClass<B>()("b", n) {}
    const from = Program.implement(Program.make("from", { inputs: { say: n }, events: [A, B] }), { uses: [], handlers: { say: ({ n }) => Effect.succeed(new A({ n })) } });
    const to = Program.implement(Program.make("to", { inputs: { one: n, two: n } }), { uses: [], handlers: { one: () => Effect.succeed([]), two: () => Effect.succeed([]) } });
    const start = (routes: any, count: number) => life(disk, Effect.gen(function* () {
      const sender = yield* Process.make(from, { id: "from" });
      for (let n = 0; n < count; n++) yield* sender.send("say", { n });
      const wire = yield* Connection.make(sender, yield* Process.make(to, { id: "to" }), routes);
      const behind = yield* wire.behind;
      yield* quiet;
      return behind;
    }));
    yield* start({ a: "one" }, 500);
    yield* start({ a: "one", b: "two" }, 0);
    expect([yield* start({ a: "one" }, 0), yield* start({ a: "one", b: "two" }, 0)]).toEqual([1, 500]);
  }));

it.effect("U1, found by the newcomer with all tests green: an answer that lands on a value a person changed meanwhile, and neither change can be undone", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    // The most natural way to write "save, then ask a slow service for a title": the answer updates the note.
    const undo = Undo.make("doc");
    const note = State.make("note", { schema: Schema.Struct({ text: Schema.String, title: Schema.String, archived: Schema.Boolean }) });
    const title = Command.make("title", { payload: {}, success: Schema.String, run: () => Effect.as(Effect.sleep("10 seconds"), "a title"), onSuccess: (title) => Effect.as(State.update(note, (all) => all && { ...all, title }), []) });
    const impl = Program.implement(Program.make("notes", { inputs: { save: { text: Schema.String }, archive: {} } }).pipe(Program.include(Undo.Protocol)), {
      uses: [note, undo, title],
      handlers: {
        save: ({ text }) => Effect.as(Effect.andThen(State.set(note, { text, title: "", archived: false }), Command.request(title, {})), []),
        archive: () => Effect.as(State.update(note, (all) => all && { ...all, archived: true }), []),
        ...undo.handlers,
      },
    });
    const p = yield* Process.make(impl, { id: "n" });
    yield* p.send("save", { text: "tea" });
    yield* p.send("archive", {});
    yield* pass(1);
    const said = [yield* p.send("undo", {}), yield* p.send("undo", {}), yield* p.send("undo", {})].map(([event]) => event!._tag);
    expect(said).toEqual(["cannot-undo", "cannot-undo", "nothing-to-undo"]);
    expect(yield* p.query(State.get(note))).toEqual({ text: "tea", title: "a title", archived: true });
  })));
