/** Connections. The codes are redteam/ideal's (C-a to C-l), beside the other checkers' names. */
import { it } from "@effect/vitest";
import { Effect, Logger, Schema, type Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import { Connection, Process, Program } from "../program/index.ts";
import { State, Store } from "../state/index.ts";
import { life, makeStore, once, quiet, type Weather } from "./kit.ts";

class Said extends Schema.TaggedClass<Said>()("said", { n: Schema.Int }) {}
class Noted extends Schema.TaggedClass<Noted>()("noted", { n: Schema.Int }) {}
class Bad extends Schema.TaggedError<Bad>()("Bad", { n: Schema.Int }) {}
const n = { n: Schema.Int };

const Sender = Program.make("sender", { inputs: { say: n, note: n }, events: [Said, Noted] });
const sender = Program.implement(Sender, {
  uses: [],
  handlers: { say: ({ n }) => Effect.succeed(new Said({ n })), note: ({ n }) => Effect.succeed(new Noted({ n })) },
});
const heard = State.make("heard", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const Receiver = Program.make("receiver", { inputs: { take: n, keep: n, log: n }, error: Bad });
type Take = Program.Handlers<typeof Receiver, typeof heard>["take"];
const hear = (word: string): Take => ({ n }) => Effect.as(State.update(heard, (all) => [...all, `${word} ${n}`]), []);
const receiver = (take: Take = hear("take")) => Program.implement(Receiver, { uses: [heard], handlers: { take, keep: hear("keep"), log: hear("log") } });

const start = <P extends Program.Any, N extends string>(impl: Program.Implementation<P, N, never>, id: string, disk: Store.Disk, weather?: Weather) =>
  Effect.provideService(Process.make(impl, { id }), Store.Store, makeStore(disk, weather));
const got = (process: Process.Process<typeof Receiver, any>) => process.query(State.get(heard));
const scoped = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) => Effect.scoped(effect);

for (const [name, weather] of [["C-a, C-b: whose answer is lost", { loseAnswer: once() }], ["C-c: that is refused", { refuse: once() }]] as const)
  it.effect(`${name}: an append of the sender, sent again, loses no event, with the wire up or made later, over a restart`, () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      yield* scoped(Effect.gen(function* () {
        const from = yield* start(sender, "s", disk, weather);
        const to = yield* start(receiver(), "r", disk);
        yield* Connection.make(from, to, { said: "take" });
        yield* quiet;
        yield* Effect.flip(from.send("say", { n: 1 }, { id: "1" }));
        yield* from.send("say", { n: 1 }, { id: "1" });
        yield* from.send("say", { n: 2 }, { id: "2" });
        yield* quiet;
        expect(yield* got(to)).toEqual(["take 1", "take 2"]);
      }));
      yield* scoped(Effect.gen(function* () {
        const to = yield* start(receiver(), "r2", disk);
        yield* Connection.make(yield* start(sender, "s", disk), to, { said: "take" });
        yield* quiet;
        expect(yield* got(to)).toEqual(["take 1", "take 2"]);
      }));
    }));

it.effect("C-d, C-e, service, workflow: one event to two inputs, and a wire added later: each wire has a place of its own", () =>
  scoped(Effect.gen(function* () {
    const disk = new Store.Disk();
    const from = yield* start(sender, "s", disk);
    const to = yield* start(receiver(), "r", disk);
    yield* from.send("note", { n: 1 });
    yield* from.send("say", { n: 2 });
    yield* Connection.make(from, to, { said: "take" });
    yield* quiet;
    yield* Connection.make(from, to, { said: "log" });
    yield* Connection.make(from, to, { noted: "keep" });
    yield* quiet;
    expect([...(yield* got(to))].sort()).toEqual(["keep 1", "log 2", "take 2"]);
  })));

it.effect("tx T6: a connection started twice delivers once", () =>
  scoped(Effect.gen(function* () {
    const disk = new Store.Disk();
    const from = yield* start(sender, "s", disk, { slow: 1 });
    const to = yield* start(receiver(), "r", disk, { slow: 1 });
    yield* Connection.make(from, to, { said: "take" });
    yield* Connection.make(from, to, { said: "take" });
    for (const n of [1, 2, 3]) yield* from.send("say", { n });
    yield* quiet;
    expect(yield* got(to)).toEqual(["take 1", "take 2", "take 3"]);
  })));

it.effect("C-f, sql: a sender that was wiped, and two senders of one program, are all heard", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const say = (id: string, ns: ReadonlyArray<number>) =>
      scoped(Effect.gen(function* () {
        const to = yield* start(receiver(), "r", disk);
        const from = yield* start(sender, id, disk);
        yield* Connection.make(from, to, { said: "take" });
        for (const n of ns) yield* from.send("say", { n });
        yield* quiet;
        return yield* got(to);
      }));
    yield* say("s", [1, 2, 3]);
    yield* say("other", [10]);
    disk.records.delete("s");
    expect(yield* say("s", [4])).toEqual(["take 1", "take 2", "take 3", "take 10", "take 4"]);
  }));

it.effect("C-g: a bad build of the receiver is refused at its start, and loses no message", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const wrong = State.make("heard", { schema: Schema.Array(Schema.Int), defaultValue: () => [] });
    const bad = Program.implement(Receiver, { uses: [wrong], handlers: { take: () => Effect.succeed([]), keep: () => Effect.succeed([]), log: () => Effect.succeed([]) } });
    yield* scoped(Effect.gen(function* () {
      const from = yield* start(sender, "s", disk);
      yield* Connection.make(from, yield* start(receiver(), "r", disk), { said: "take" });
      yield* from.send("say", { n: 1 });
      yield* quiet;
    }));
    yield* scoped(Effect.gen(function* () {
      yield* (yield* start(sender, "s", disk)).send("say", { n: 2 });
      expect(yield* Effect.flip(start(bad, "r", disk))).toMatchObject({ _tag: "Refused", reason: "unreadable" });
    }));
    yield* scoped(Effect.gen(function* () {
      const to = yield* start(receiver(), "r", disk);
      yield* Connection.make(yield* start(sender, "s", disk), to, { said: "take" });
      yield* quiet;
      expect(yield* got(to)).toEqual(["take 1", "take 2"]);
    }));
  }));

it.effect("P5, tx: a message the receiver refuses is kept with its reason, and the connection goes on", () =>
  Effect.gen(function* () {
    const logged: Array<unknown> = [];
    const disk = new Store.Disk();
    yield* scoped(Effect.gen(function* () {
      const from = yield* start(sender, "s", disk);
      const to = yield* start(receiver((message) => (message.n === 2 ? Effect.andThen(State.set(heard, ["half done"]), Effect.fail(new Bad({ n: 2 }))) : hear("take")(message))), "r", disk);
      yield* Connection.make(from, to, { said: "take" });
      for (const n of [1, 2, 3]) yield* from.send("say", { n });
      yield* quiet;
      expect(yield* got(to)).toEqual(["take 1", "take 3"]);
      const notes = (yield* Stream.runCollect(to.journal.records())).map((record) => (record.note as any).refused);
      expect(notes).toEqual([undefined, { _tag: "Bad", n: 2 }, undefined]);
      expect(logged.length).toBe(1);
    })).pipe(Effect.provide(Logger.layer([Logger.make((entry) => void logged.push(entry.message))])));
  }));

it.effect("C-i, atom: a handler that dies once, and a store that is away for a moment, end nothing, and somebody is told", () =>
  Effect.gen(function* () {
    const logged: Array<unknown> = [];
    const disk = new Store.Disk();
    let buggy = true;
    yield* scoped(Effect.gen(function* () {
      const from = yield* start(sender, "s", disk);
      const take: Take = (message) => Effect.suspend(() => {
        if (message.n === 1 && buggy) throw ((buggy = false), new TypeError("undefined is not a function"));
        return hear("take")(message);
      });
      const to = yield* start(receiver(take), "r", disk, { refuse: once((text) => text.includes('"n":2')) });
      yield* Connection.make(from, to, { said: "take" });
      for (const n of [1, 2, 3]) yield* from.send("say", { n });
      yield* quiet;
      yield* TestClock.adjust("1 minute");
      yield* quiet;
      expect(yield* got(to)).toEqual(["take 1", "take 2", "take 3"]);
      expect(logged.length).toBe(2);
    })).pipe(Effect.provide(Logger.layer([Logger.make((entry) => void logged.push(entry.message))])));
  }));

it.effect("C-k, service: two live copies of the sender: every event is heard once, and none that was not kept", () =>
  Effect.gen(function* () {
    for (let seed = 0; seed < 10; seed++)
      yield* scoped(Effect.gen(function* () {
        const disk = new Store.Disk();
        const one = yield* start(sender, "s", disk, { slow: 1 });
        const two = yield* start(sender, "s", disk, { slow: seed % 3 });
        const to = yield* start(receiver(), "r", disk);
        yield* Connection.make(one, to, { said: "take" });
        yield* Effect.all(Array.from({ length: 12 }, (_, n) => ((n * 7 + seed) % 3 === 0 ? one : two).send("say", { n })), { concurrency: "unbounded" });
        yield* quiet;
        yield* TestClock.adjust("1 second"); // the wire looks for what the other copy wrote
        yield* quiet;
        const kept = (yield* Stream.runCollect(one.events())).map(({ event }) => `take ${(event as any).n}`);
        expect(yield* got(to)).toEqual(kept);
        expect(kept.length).toBe(12);
      }));
  }));

it.effect("C-l: an event renamed while an old one waits is handed over when the program says so, and else an error is logged", () =>
  Effect.gen(function* () {
    class Spoke extends Schema.TaggedClass<Spoke>()("spoke", { n: Schema.Int }) {}
    const talk = (renamedEvents: Record<string, ReadonlyArray<string>>) =>
      Program.implement(Program.make("sender", { inputs: { say: n }, events: [Spoke, Noted], renamedEvents }), { uses: [], handlers: { say: ({ n }) => Effect.succeed(new Spoke({ n })) } });
    const seen = (renamedEvents: Record<string, ReadonlyArray<string>>) =>
      Effect.gen(function* () {
        const logged: Array<unknown> = [];
        const disk = new Store.Disk();
        yield* scoped(Effect.flatMap(start(sender, "s", disk), (from) => from.send("say", { n: 1 })));
        const heard = yield* scoped(Effect.gen(function* () {
          const to = yield* start(receiver(), "r", disk);
          yield* Connection.make(yield* start(talk(renamedEvents), "s", disk), to, { spoke: "take" });
          yield* quiet;
          return yield* got(to);
        })).pipe(Effect.provide(Logger.layer([Logger.make((entry) => void logged.push(entry.message))])));
        return [heard, logged.length];
      });
    expect(yield* seen({ spoke: ["said"] })).toEqual([["take 1"], 0]);
    expect(yield* seen({})).toEqual([[], 1]);
  }));

it.effect("a receiver that is down misses nothing, and a wire says how far behind it is", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    yield* scoped(Effect.flatMap(start(sender, "s", disk), (from) => Effect.forEach([1, 2, 3], (n) => from.send("say", { n }))));
    yield* scoped(Effect.gen(function* () {
      const to = yield* start(receiver(), "r", disk, { slow: 5 });
      const wire = yield* Connection.make(yield* start(sender, "s", disk), to, { said: "take" });
      expect(yield* wire.behind).toBe(3);
      yield* quiet;
      expect([yield* wire.behind, yield* got(to)]).toEqual([0, ["take 1", "take 2", "take 3"]]);
    }));
  }));

it.effect("many ends, stopped at any moment: 40 drawn worlds of two senders and two receivers lose and double nothing", () =>
  Effect.gen(function* () {
    for (let seed = 1; seed <= 40; seed++) {
      let r = seed;
      const next = (n: number) => (r = (r * 48271) % 2147483647) % n;
      const disk = new Store.Disk();
      const want: Record<string, Array<string>> = { s1: [], s2: [] };
      const world = (wires: ReadonlyArray<boolean>) => Effect.gen(function* () {
        const weather = () => ({ slow: next(3) });
        const from = { s1: yield* start(sender, "s1", disk, weather()), s2: yield* start(sender, "s2", disk, weather()) };
        const r1 = yield* start(receiver(), "r1", disk, weather());
        const r2 = yield* start(receiver(), "r2", disk, weather());
        if (wires[0]) yield* Connection.make(from.s1, r1, { said: "take" });
        if (wires[1]) yield* Connection.make(from.s2, r1, { said: "take" });
        if (wires[2]) yield* Connection.make(from.s1, r2, { said: "take" });
        return { ...from, r1, r2 };
      });
      let count = 0;
      for (let life = 0; life < 5; life++)
        yield* scoped(Effect.gen(function* () {
          const all = yield* world([next(3) > 0, next(3) > 0, next(3) > 0]);
          for (let i = 0; i < 4; i++) {
            const from = next(2) === 0 ? "s1" : "s2";
            want[from]!.push(`take ${++count}`);
            yield* all[from].send("say", { n: count });
          }
        }));
      yield* scoped(Effect.gen(function* () {
        const { r1, r2 } = yield* world([true, true, true]);
        yield* quiet;
        yield* quiet;
        const all = yield* got(r1);
        for (const from of ["s1", "s2"]) expect(all.filter((each) => want[from]!.includes(each))).toEqual(want[from]);
        expect(yield* got(r2)).toEqual(want["s1"]);
      }));
    }
  }));
