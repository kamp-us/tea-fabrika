/** What the second opinion found (`lab/redteam/record/`, codes are its own), each as what must be true. */
import { it } from "@effect/vitest";
import { Effect, Logger, PubSub, Schema } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect } from "vitest";
import * as Every from "../lib/Every.ts";
import * as RateLimit from "../lib/RateLimit.ts";
import * as Undo from "../lib/Undo.ts";
import { Command, Connection, Process, Program } from "../program/index.ts";
import { Journal, State, Store } from "../state/index.ts";
import { life, quiet } from "./kit.ts";

class No extends Schema.TaggedError<No>()("No", {}) {}
class Saved extends Schema.TaggedClass<Saved>()("saved", {}) {}
const texts = State.make("texts", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const n = { n: Schema.Int };
const silent = Effect.provide(Logger.layer([]));
const pass = (times: number, step: "10 seconds" | "1 minute" = "10 seconds") => Effect.forEach(Array.from({ length: times }), () => Effect.andThen(TestClock.adjust(step), quiet), { discard: true });

describe("the step", () => {
  it.effect("S3: a repeat of a kept message does not run its handler again", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const live = yield* PubSub.unbounded<string>();
      const page = yield* PubSub.subscribe(live);
      const P = Program.make("p", { inputs: { save: { text: Schema.String } }, events: [Saved] });
      const impl = Program.implement(P, { uses: [texts], handlers: { save: ({ text }) => Effect.andThen(PubSub.publish(live, text), Effect.as(State.update(texts, (all) => [...all, text]), new Saved())) } });
      const p = yield* Process.make(impl, { id: "p" });
      for (let n = 0; n < 3; n++) expect(yield* p.send("save", { text: "tea" }, { id: "1" })).toMatchObject([{ _tag: "saved" }]);
      expect(yield* PubSub.takeUpTo(page, 10)).toEqual(["tea"]);
    })));

  it.effect("S4: a copy that is behind reads on before it refuses, for the program's own error and for the host's", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const Door = Program.make("door", { inputs: { add: { text: Schema.String }, take: { text: Schema.String } }, events: [Saved], error: No });
      const impl = Program.implement(Door, {
        uses: [texts],
        handlers: {
          add: ({ text }) => Effect.as(State.update(texts, (all) => [...all, text]), []),
          take: ({ text }) => Effect.flatMap(State.get(texts), (all) => (all.includes(text) ? Effect.succeed(new Saved()) : Effect.fail(new No()))),
        },
      });
      const one = yield* Process.make(impl, { id: "p" });
      const two = yield* Process.make(impl, { id: "p" });
      yield* one.send("add", { text: "tea" });
      expect(yield* two.send("take", { text: "tea" })).toMatchObject([{ _tag: "saved" }]);
      expect(yield* Effect.flip(two.send("take", { text: "milk" }))).toMatchObject({ _tag: "No" });
    })));

  it.effect("S5: the host has its say over a start step too", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      let ran = 0;
      const wipe = Command.make("wipe", { payload: {}, success: Schema.Void, run: () => Effect.sync(() => void ran++), onSuccess: () => Effect.succeed([]) });
      const impl = Program.implement(Program.make("p", { inputs: {} }), { uses: [wipe], start: Effect.as(Command.request(wipe, {}), []), handlers: {} });
      const exit = yield* Effect.exit(Process.make(impl, { id: "p", permit: ({ requests }) => (requests.length > 0 ? "no outside work" : undefined) }));
      yield* quiet;
      expect([exit._tag, ran]).toEqual(["Failure", 0]);
    })));

  it.effect("S6: a refused use that the program catches is not counted", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const limit = RateLimit.make("l", { limit: 1, window: "1 hour" });
      const impl = Program.implement(Program.make("p", { inputs: { go: {} } }), { uses: [limit], handlers: { go: () => Effect.as(Effect.ignore(RateLimit.take(limit)), []) } });
      const p = yield* Process.make(impl, { id: "p" });
      for (let n = 0; n < 5; n++) yield* p.send("go", {});
      expect(yield* p.query(State.get(limit.states[0]))).toMatchObject({ count: 1 });
    })));
});

describe("outside work and time", () => {
  it.effect("C1: a request that always dies lets the others go first, is asked less and less often, and can be given up", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const done: Array<number> = [];
      let tries = 0;
      const work = Command.make("work", { payload: n, success: Schema.Void, run: ({ n }) => Effect.sync(() => { if (n === 1) { tries++; throw new TypeError("a bug on this one"); } done.push(n); }), onSuccess: () => Effect.succeed([]) });
      const impl = Program.implement(Program.make("p", { inputs: { go: n } }), { uses: [work], handlers: { go: (p) => Effect.as(Command.request(work, p), []) } });
      const p = yield* Process.make(impl, { id: "p" });
      const ask = yield* Effect.forkScoped(p.ask("go", { n: 1 }));
      yield* quiet;
      for (const n of [2, 3]) yield* p.send("go", { n });
      yield* pass(10, "1 minute");
      expect(done).toEqual([2, 3]);
      expect(tries).toBeLessThan(12);
      const [stuck] = yield* p.requests;
      expect(stuck).toMatchObject({ command: "work", payload: { n: 1 } });
      yield* p.abandon(stuck!.id);
      yield* quiet;
      expect([yield* p.waiting, ask.pollUnsafe()?._tag]).toEqual([[], "Success"]);
      const last = tries;
      yield* pass(10, "1 minute");
      expect(tries).toBe(last);
    })).pipe(silent));

  it.effect("C2: a kept answer that today's code cannot read stops the start", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const make = (success: Schema.Codec<any, any>, broken: boolean) => {
        const work = Command.make("work", { payload: {}, success, run: () => Effect.succeed("receipt"), onSuccess: () => (broken ? Effect.die("a bug") : Effect.succeed([])) });
        return Program.implement(Program.make("p", { inputs: { go: {} } }), { uses: [work], handlers: { go: () => Effect.as(Command.request(work, {}), []) } });
      };
      yield* life(disk, Effect.gen(function* () {
        yield* (yield* Process.make(make(Schema.String, true), { id: "p" })).send("go", {});
        yield* quiet;
      }));
      expect(yield* Effect.flip(life(disk, Process.make(make(Schema.Struct({ receipt: Schema.String }), false), { id: "p" })))).toMatchObject({ _tag: "Refused", name: "work", reason: "unreadable" });
    }).pipe(silent));

  it.effect("a copy that newer code has stopped says so once, and does not go on trying", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const logged: Array<string> = [];
      let answer: () => void = () => undefined;
      const work = Command.make("work", { payload: {}, success: Schema.Void, run: () => Effect.callback<void>((resume) => void (answer = () => resume(Effect.void))), onSuccess: () => Effect.succeed([]) });
      const make = (v: State.State<"v", number | undefined>) => Program.implement(Program.make("p", { inputs: { go: {}, set: {} } }), { uses: [work, v], handlers: { go: () => Effect.as(Command.request(work, {}), []), set: () => Effect.as(State.set(v, 1), []) } });
      yield* Effect.gen(function* () {
        const old = yield* Process.make(make(State.make("v", { schema: Schema.Int })), { id: "p" });
        yield* old.send("go", {});
        yield* quiet;
        const answered = answer;
        yield* Effect.scoped(Effect.flatMap(Process.make(make(State.make("v", { schema: Schema.Int, migrate: [(n: number) => n] })), { id: "p" }), (p) => p.send("set", {})));
        answered();
        yield* pass(30, "1 minute");
        expect(logged.length).toBeGreaterThan(0);
        expect(logged.length).toBeLessThan(5);
      }).pipe(Effect.provide(Logger.layer([Logger.make((entry) => void logged.push(String(entry.message)))])));
    })));

  it.effect("C5: an idle timer never pushes a person's change out of undo's memory, over a restart too", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const undo = Undo.make("doc");
      const Doc = Program.make("doc", { inputs: { set: { text: Schema.String } } }).pipe(Program.include(Undo.Protocol));
      const impl = Program.implement(Doc, { uses: [texts, undo, Every.make("beat", "10 seconds", Effect.succeed([]))], handlers: { set: ({ text }) => Effect.as(State.set(texts, [text]), []), ...undo.handlers } });
      const open = Process.make(impl, { id: "d", remember: 5, snapshotEvery: 7 });
      yield* life(disk, Effect.gen(function* () {
        yield* (yield* open).send("set", { text: "one" });
        yield* pass(30);
      }));
      yield* life(disk, Effect.gen(function* () {
        const p = yield* open;
        yield* pass(10);
        expect(yield* p.send("undo", {})).toMatchObject([{ _tag: "undone", input: "set" }]);
      }));
    }));

  it.effect("G1: a removed member leaves memory and the snapshot once no step can go back to it", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const queue = State.family("queue", { key: Schema.Int, schema: Schema.String });
      yield* life(disk, Effect.gen(function* () {
        const journal = yield* Journal.open("j", { states: [queue], settings: { snapshotEvery: 100, remember: 10 } });
        for (let n = 0; n < 200; n++) {
          yield* journal.step(State.set(queue(n), "work"));
          yield* journal.step(State.remove(queue(n)));
        }
      }));
      expect(JSON.parse(disk.snapshots.get("j")!).cells.length).toBeLessThan(10);
    }));

  it.effect("G2: a wire that never had news does not make each start read the sender from the beginning", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      class A extends Schema.TaggedClass<A>()("a", n) {}
      class B extends Schema.TaggedClass<B>()("b", n) {}
      const from = Program.implement(Program.make("from", { inputs: { a: n, b: n }, events: [A, B] }), { uses: [], handlers: { a: ({ n }) => Effect.succeed(new A({ n })), b: ({ n }) => Effect.succeed(new B({ n })) } });
      const got = State.make("got", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
      const take = (name: string) => ({ n }: { readonly n: number }) => Effect.as(State.update(got, (all) => [...all, `${name}${n}`]), []);
      const to = Program.implement(Program.make("to", { inputs: { one: n, two: n } }), { uses: [got], handlers: { one: take("a"), two: take("b") } });
      const start = (count: number, last?: number) => life(disk, Effect.gen(function* () {
        const sender = yield* Process.make(from, { id: "from" });
        for (let n = 0; n < count; n++) yield* sender.send("a", { n });
        if (last !== undefined) yield* sender.send("b", { n: last });
        const receiver = yield* Process.make(to, { id: "to" });
        const wire = yield* Connection.make(sender, receiver, { a: "one", b: "two" });
        const behind = yield* wire.behind;
        while ((yield* wire.behind) > 0) yield* quiet;
        const all = yield* receiver.query(State.get(got));
        return [behind, all.length, all.at(-1)];
      }));
      expect(yield* start(1100)).toEqual([1100, 1100, "a1099"]);
      const [behind] = yield* start(0);
      expect(behind).toBeLessThan(200);
      expect((yield* start(0, 7)).slice(1)).toEqual([1101, "b7"]);
    }));
});

describe("code that changed", () => {
  const price = (migrate: ReadonlyArray<(saved: number) => number> = []) => State.make("price", { schema: Schema.Int, defaultValue: () => 0, migrate });
  it.effect("V4, V4b: a new meaning is given with the code that turns the old one into it: once, by `get`, in a family, over restarts and later changes", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const euros = price(), cents = price([(n) => n * 100]), tenths = price([(n) => n * 100, (n) => n * 10]);
      yield* life(disk, Effect.flatMap(Journal.open("k", { states: [euros] }), (j) => j.step(State.set(euros, 5))));
      for (let n = 0; n < 2; n++) expect(yield* life(disk, Effect.flatMap(Journal.open("k", { states: [cents] }), (j) => j.query(State.get(cents))))).toBe(500);
      // Set to the very number that is saved: another value all the same.
      yield* life(disk, Effect.flatMap(Journal.open("k", { states: [cents] }), (j) => j.step(State.set(cents, 5))));
      expect(yield* life(disk, Effect.flatMap(Journal.open("k", { states: [cents] }), (j) => j.query(State.get(cents))))).toBe(5);
      expect(yield* life(disk, Effect.flatMap(Journal.open("k", { states: [tenths] }), (j) => j.query(State.get(tenths))))).toBe(50);
      expect(yield* Effect.flip(life(disk, Journal.open("k", { states: [euros] })))).toMatchObject({ _tag: "Refused", reason: "newer" });
      // A family, over a snapshot.
      const prices = (migrate: ReadonlyArray<(saved: number) => number> = []) => State.family("prices", { schema: Schema.Int, migrate });
      const before = prices();
      yield* life(disk, Effect.flatMap(Journal.open("f", { states: [before], settings: { snapshotEvery: 1 } }), (j) => j.step(State.set(before("tea"), 7))));
      const now = prices([(n) => n * 100]);
      expect(yield* life(disk, Effect.flatMap(Journal.open("f", { states: [now] }), (j) => j.query(State.entries(now))))).toEqual([["tea", 700]]);
    }));

  it.effect("V5b: a union writes through the member that knows every field", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const [Old, New] = [Schema.Struct({ text: Schema.String }), Schema.Struct({ text: Schema.String, pinned: Schema.Boolean })];
      const both = State.make("note", { schema: Schema.Union([Old, New]) });
      const journal = yield* Journal.open("j", { states: [both] });
      yield* journal.step(State.set(both, { text: "tea", pinned: true }));
      yield* journal.step(State.update(both, (note) => note));
      expect(yield* journal.query(State.get(both))).toEqual({ text: "tea", pinned: true });
    })));

  it.effect("V9b: an input or an event that was renamed with no word is refused, and does not hear all again", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const tag = <const T extends string>(name: T) => Schema.TaggedStruct(name, n);
      const from = (event: string, more: object = {}) => Program.implement(Program.make("from", { inputs: { say: n }, events: [tag(event)], ...more } as never) as Program.Any, { uses: [], handlers: { say: ({ n }: any) => Effect.succeed({ _tag: event, n }) } } as never) as Program.Implementation<any, any, never>;
      const got = State.make("got", { schema: Schema.Array(Schema.Int), defaultValue: () => [] });
      const to = (input: string, more: object = {}) => Program.implement(Program.make("to", { inputs: { [input]: n }, ...more } as never) as Program.Any, { uses: [got], handlers: { [input]: ({ n }: any) => Effect.as(State.update(got, (all) => [...all, n]), []) } } as never) as Program.Implementation<any, any, never>;
      const day = (a: Program.Implementation<any, any, never>, b: Program.Implementation<any, any, never>, routes: object, k: number) =>
        life(disk, Effect.gen(function* () {
          const [s, r] = [yield* Process.make(a, { id: "s" }), yield* Process.make(b, { id: "r" })];
          yield* Connection.make(s, r, routes as never);
          yield* s.send("say" as never, { n: k } as never);
          yield* quiet;
          return yield* r.query(State.get(got) as never) as Effect.Effect<ReadonlyArray<number>, any>;
        })) as Effect.Effect<ReadonlyArray<number>, any>;
      expect(yield* day(from("said"), to("take"), { said: "take" }, 1)).toEqual([1]);
      expect(yield* Effect.flip(day(from("said"), to("keep"), { said: "keep" }, 2))).toMatchObject({ _tag: "Refused", name: "take", reason: "unknown" });
      expect(yield* Effect.flip(day(from("told"), to("take"), { told: "take" }, 2))).toMatchObject({ _tag: "Refused", name: "said", reason: "unknown" });
      expect(yield* day(from("told", { renamedEvents: { said: "told" } }), to("keep", { renamedInputs: { take: "keep" } }), { told: "keep" }, 2)).toEqual([1, 2]);
      expect(yield* day(from("new", { retired: ["said", "told"] }), to("other", { retired: ["take", "keep"] }), { new: "other" }, 3)).toEqual([1, 2, 3]);
    }).pipe(silent));

  it.effect("V10: a record with a part that this kernel does not know is refused", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      yield* life(disk, Effect.flatMap(Journal.open("j", { states: [texts] }), (j) => j.step(State.set(texts, ["tea"]))));
      const held = disk.records.get("j")!;
      held.texts[0] = JSON.stringify({ ...JSON.parse(held.texts[0]!), sealed: true });
      expect(yield* Effect.flip(life(disk, Journal.open("j", { states: [texts] })))).toMatchObject({ _tag: "Refused", reason: "unreadable" });
    }));

  it.effect("a library that renames its own state says so itself", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const [a, b] = [State.make("Lib/a", { schema: Schema.Int, defaultValue: () => 0 }), State.make("Lib/b", { schema: Schema.Int, defaultValue: () => 0 })];
      const P = Program.make("p", { inputs: { go: {} } });
      yield* life(disk, Effect.flatMap(Process.make(Program.implement(P, { uses: [{ states: [a] }], handlers: { go: () => Effect.as(State.set(a, 4), []) } }), { id: "p" }), (p) => p.send("go", {})));
      const now = Program.implement(P, { uses: [{ states: [b], renamed: { "Lib/a": "Lib/b" } }], handlers: { go: () => Effect.succeed([]) } });
      expect(yield* life(disk, Effect.flatMap(Process.make(now, { id: "p" }), (p) => p.query(State.get(b))))).toBe(4);
    }));
});

describe("undo beside a late answer", () => {
  const note = State.make("note", { schema: Schema.Struct({ text: Schema.String, title: Schema.String, archived: Schema.Boolean }) });
  const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
  const undo = Undo.make("doc");
  const title = Command.make("title", { payload: {}, success: Schema.String, mode: "concurrent", run: () => Effect.as(Effect.sleep("10 seconds"), "a title"), onSuccess: (title) => Effect.as(State.update(note, (all) => all && { ...all, title }), []) });
  const other = Command.make("other", { payload: {}, success: Schema.Void, mode: "concurrent", run: () => Effect.sleep("20 seconds"), onSuccess: () => Effect.as(State.update(count, (n) => n + 1), []) });
  const Doc = Program.make("notes", { inputs: { save: { text: Schema.String }, archive: {}, count: {} } }).pipe(Program.include(Undo.Protocol));
  const impl = Program.implement(Doc, {
    uses: [note, count, undo, title, other],
    handlers: {
      save: ({ text }) => Effect.as(Effect.andThen(State.set(note, { text, title: "", archived: false }), Command.request(title, {})), []),
      archive: () => Effect.as(State.update(note, (all) => all && { ...all, archived: !all.archived }), []),
      count: () => Effect.as(Effect.andThen(State.update(count, (n) => n + 10), Command.request(other, {})), []),
      ...undo.handlers,
    },
  });
  const open = Process.make(impl, { id: "n" });
  const words = (p: Effect.Success<typeof open>, input: "undo" | "redo") => Effect.map(p.send(input, {}), ([event]) => `${event!._tag}${"input" in event! ? ` ${event.input}` : ""}`);

  it.effect("U1: an answer that lands after a person changed the same value is what happened last, and all three come back", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const p = yield* open;
      yield* p.send("save", { text: "tea" });
      yield* p.send("archive", {});
      yield* pass(1);
      const last = yield* p.query(State.get(note));
      expect(last).toEqual({ text: "tea", title: "a title", archived: true });
      expect([yield* words(p, "undo"), yield* words(p, "undo"), yield* words(p, "undo"), yield* words(p, "undo")]).toEqual(["undone title", "undone archive", "undone save", "nothing-to-undo"]);
      expect(yield* p.query(State.get(note))).toBe(undefined);
      expect([yield* words(p, "redo"), yield* words(p, "redo"), yield* words(p, "redo")]).toEqual(["redone save", "redone archive", "redone title"]);
      expect(yield* p.query(State.get(note))).toEqual(last);
    })));

  it.effect("C3: an answer that lands after its input was undone can be undone too", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const p = yield* open;
      yield* p.send("count", {});
      expect(yield* words(p, "undo")).toBe("undone count");
      yield* pass(2);
      expect(yield* p.query(State.get(count))).toBe(1);
      expect([yield* words(p, "undo"), yield* p.query(State.get(count))]).toEqual(["undone other", 0]);
    })));

  it.effect("an input whose first step is out of the history is not taken back by half when its answer comes", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const p = yield* Process.make(impl, { id: "n", remember: 3 });
      yield* p.send("count", {});
      for (let n = 0; n < 4; n++) yield* p.send("archive", {}); // changes nothing: there is no note yet
      yield* p.send("save", { text: "tea" });
      for (let n = 0; n < 3; n++) yield* p.send("archive", {});
      yield* pass(2);
      const before = yield* p.query(State.get(count));
      expect(before).toBe(11);
      for (let n = 0; n < 5; n++) yield* words(p, "undo");
      expect(yield* p.query(State.get(count))).toBe(11);
    })));

  it.effect("40 drawn histories with late answers, undos, redos and restarts: undo always gets back to nothing, and redo to where it was", () =>
    Effect.gen(function* () {
      for (let seed = 1; seed <= 40; seed++) {
        let r = seed * 101;
        const next = (n: number) => (r = (r * 48271) % 2147483647) % n;
        const disk = new Store.Disk();
        for (let lives = 0; lives < 3; lives++)
          yield* life(disk, Effect.gen(function* () {
            const p = yield* Process.make(impl, { id: "n", snapshotEvery: 4 });
            for (let i = 0; i < 8; i++) {
              const roll = next(8);
              if (roll < 2) yield* p.send("save", { text: `${seed}.${i}` });
              else if (roll < 3) yield* p.send("archive", {});
              else if (roll < 5) yield* p.send("count", {});
              else if (roll < 6) yield* pass(1);
              else expect(yield* words(p, roll < 7 ? "undo" : "redo")).not.toMatch(/cannot/);
            }
            if (lives < 2) return;
            yield* pass(4);
            const now = Effect.all([State.get(note), State.get(count)]);
            const last = yield* p.query(now);
            // Whether something was undone before is not part of `last`, so count what is taken back here.
            let taken = 0;
            for (let said = ""; ; taken++) {
              said = yield* words(p, "undo");
              expect(said).not.toMatch(/cannot/);
              if (said === "nothing-to-undo") break;
            }
            expect([seed, yield* p.query(now)]).toEqual([seed, [undefined, 0]]);
            for (let n = 0; n < taken; n++) expect(yield* words(p, "redo")).toMatch(/redone/);
            expect([seed, yield* p.query(now)]).toEqual([seed, last]);
          }));
      }
    }), 60_000);
});
