/** Connections: where an event is lost, or handled twice, with no word to anyone. */
import { it } from "@effect/vitest";
import { Context, Effect, Layer, Logger, Schema } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import { Process, Program, State, Step } from "../../../contenders/ideal/kalfa/index.ts";
import { breaks, calm, once, quiet, start } from "../kit.ts";

class Said extends Schema.TaggedClass<Said>()("said", { n: Schema.Int }) {}
class Noted extends Schema.TaggedClass<Noted>()("noted", { n: Schema.Int }) {}
const N = Schema.Struct({ n: Schema.Int });

const Sender = Program.make("sender", {
  say: Program.input({ payload: N, says: [Said] }, function* ({ n }) {
    return new Said({ n });
  }),
  note: Program.input({ payload: N, says: [Noted] }, function* ({ n }) {
    return new Noted({ n });
  }),
});

const heard = State.make("heard", { schema: Schema.Array(Schema.String), initial: [] });
const Receiver = Program.make("receiver", {
  take: Program.input({ payload: Said, says: [] }, function* ({ n }) {
    yield* State.update(heard, (all) => [...all, `take ${n}`]);
  }),
  keep: Program.input({ payload: Noted, says: [] }, function* ({ n }) {
    yield* State.update(heard, (all) => [...all, `keep ${n}`]);
  }),
  log: Program.input({ payload: Said, says: [] }, function* ({ n }) {
    yield* State.update(heard, (all) => [...all, `log ${n}`]);
  }),
});

breaks("C-a: an append that is stored but whose answer is lost: the event still reaches the receiver", () =>
  Effect.gen(function* () {
    const store = new Map();
    const weather = calm();
    const sender = yield* start(Sender, "sender", store, { weather });
    const receiver = yield* start(Receiver, "receiver", store);
    yield* Process.connect(sender, receiver, { said: "take" });
    yield* sender.send.say({ n: 1 }, { id: "m1" });
    yield* quiet;
    weather.loseAnswer = once((process) => process === "sender");
    yield* Effect.flip(sender.send.say({ n: 2 }, { id: "m2" })); // stored, but the sender is told it failed
    yield* sender.send.say({ n: 2 }, { id: "m2" }); // so it does the right thing, and sends again under the same id
    yield* sender.send.say({ n: 3 }, { id: "m3" });
    yield* quiet;
    expect((yield* sender.history).length).toBe(3); // the sender's journal has all three
    expect(yield* receiver.query(State.get(heard))).toEqual(["take 1", "take 2", "take 3"]);
  }).pipe(Effect.scoped),
);

breaks("C-b: a restart of both ends does not bring that event back either: the receiver's position has passed it", () =>
  Effect.gen(function* () {
    const store = new Map();
    const weather = calm();
    yield* Effect.gen(function* () {
      const sender = yield* start(Sender, "sender", store, { weather });
      yield* Process.connect(sender, yield* start(Receiver, "receiver", store), { said: "take" });
      yield* quiet; // the connection is up and waiting
      weather.loseAnswer = once(() => true);
      yield* Effect.flip(sender.send.say({ n: 1 }, { id: "m1" }));
      yield* sender.send.say({ n: 1 }, { id: "m1" });
      yield* sender.send.say({ n: 2 }, { id: "m2" });
      yield* quiet;
    }).pipe(Effect.scoped);
    const sender = yield* start(Sender, "sender", store);
    const receiver = yield* start(Receiver, "receiver", store);
    yield* Process.connect(sender, receiver, { said: "take" });
    yield* quiet;
    expect(yield* receiver.query(State.get(heard))).toEqual(["take 1", "take 2"]);
  }).pipe(Effect.scoped),
);

breaks("C-c: a connection made just after the sender's store refused one append: earlier events still arrive", () =>
  Effect.gen(function* () {
    const store = new Map();
    const weather = calm();
    const sender = yield* start(Sender, "sender", store, { weather });
    yield* sender.send.say({ n: 1 }); // the receiver is down
    weather.refuse = once(() => true);
    yield* Effect.flip(sender.send.say({ n: 2 })); // refused, nothing stored. The sender's memory is dropped until its next step
    const receiver = yield* start(Receiver, "receiver", store);
    yield* Process.connect(sender, receiver, { said: "take" }); // the backlog is read from that empty memory
    yield* quiet;
    yield* sender.send.say({ n: 3 });
    yield* quiet;
    expect(yield* receiver.query(State.get(heard))).toEqual(["take 1", "take 3"]);
  }).pipe(Effect.scoped),
);

breaks("C-d: one event to two inputs of one receiver, as two connections: both inputs get it", () =>
  Effect.gen(function* () {
    const store = new Map();
    const sender = yield* start(Sender, "sender", store);
    const receiver = yield* start(Receiver, "receiver", store);
    // One `connect` cannot say this: its routes are keyed by event. Two compile.
    yield* Process.connect(sender, receiver, { said: "take" });
    yield* Process.connect(sender, receiver, { said: "log" });
    yield* sender.send.say({ n: 1 });
    yield* quiet;
    expect([...(yield* receiver.query(State.get(heard)))].sort()).toEqual(["log 1", "take 1"]);
  }).pipe(Effect.scoped),
);

breaks("C-e: a second connection between the same two processes, added later, hears what it is wired to", () =>
  Effect.gen(function* () {
    const store = new Map();
    const sender = yield* start(Sender, "sender", store);
    const receiver = yield* start(Receiver, "receiver", store);
    yield* sender.send.note({ n: 1 });
    yield* sender.send.say({ n: 2 });
    yield* Process.connect(sender, receiver, { said: "take" });
    yield* quiet;
    yield* Process.connect(sender, receiver, { noted: "keep" }); // event 1 is before the shared position
    yield* quiet;
    expect([...(yield* receiver.query(State.get(heard)))].sort()).toEqual(["keep 1", "take 2"]);
  }).pipe(Effect.scoped),
);

breaks("C-f: a sender whose data was wiped (decision 3154) and starts again is still heard", () =>
  Effect.gen(function* () {
    const store = new Map();
    const receiver = yield* start(Receiver, "receiver", store);
    yield* Effect.gen(function* () {
      const sender = yield* start(Sender, "sender", store);
      yield* Process.connect(sender, receiver, { said: "take" });
      for (const n of [1, 2, 3]) yield* sender.send.say({ n });
      yield* quiet;
    }).pipe(Effect.scoped);
    store.delete("sender"); // only the sender's saved shape changed, so only its data is wiped
    const sender = yield* start(Sender, "sender", store);
    yield* Process.connect(sender, receiver, { said: "take" });
    for (const n of [4, 5]) yield* sender.send.say({ n });
    yield* quiet;
    expect(yield* receiver.query(State.get(heard))).toEqual(["take 1", "take 2", "take 3", "take 4", "take 5"]);
  }).pipe(Effect.scoped),
);

breaks("C-g: a bad deploy of the receiver, fixed a minute later, loses no message", () =>
  Effect.gen(function* () {
    const store = new Map();
    const sender = yield* start(Sender, "sender", store);
    yield* Effect.gen(function* () {
      const receiver = yield* start(Receiver, "receiver", store);
      yield* Process.connect(sender, receiver, { said: "take" });
      yield* sender.send.say({ n: 1 });
      yield* quiet;
    }).pipe(Effect.scoped);
    // The bad build reads the saved state with a schema that does not fit it.
    const wrong = State.make("heard", { schema: Schema.Array(Schema.Int), initial: [] });
    const Bad = Program.make("receiver", {
      take: Program.input({ payload: Said, says: [] }, function* ({ n }) {
        yield* State.update(wrong, (all) => [...all, n]);
      }),
    });
    yield* Effect.gen(function* () {
      yield* Process.connect(sender, yield* start(Bad, "receiver", store), { said: "take" });
      yield* sender.send.say({ n: 2 });
      yield* quiet;
    }).pipe(Effect.scoped);
    // The good build comes back.
    const receiver = yield* start(Receiver, "receiver", store);
    yield* Process.connect(sender, receiver, { said: "take" });
    yield* sender.send.say({ n: 3 });
    yield* quiet;
    expect(yield* receiver.query(State.get(heard))).toEqual(["take 1", "take 2", "take 3"]);
  }).pipe(Effect.scoped, Effect.provide(Logger.layer([]))),
);

class Offline extends Schema.TaggedError<Offline>()("Offline", {}) {}
breaks("C-h: a receiver whose host is offline for one moment gets the message again", () =>
  Effect.gen(function* () {
    const store = new Map();
    let offline = true;
    const Uploader = Program.make("uploader", {
      take: Program.input({ payload: Said, says: [] }, function* ({ n }) {
        if (offline) return yield* new Offline();
        yield* State.update(heard, (all) => [...all, `uploaded ${n}`]);
      }),
    });
    const sender = yield* start(Sender, "sender", store);
    const uploader = yield* start(Uploader, "uploader", store);
    yield* Process.connect(sender, uploader, { said: "take" });
    yield* sender.send.say({ n: 1 });
    yield* quiet;
    offline = false;
    yield* TestClock.adjust("1 hour");
    yield* quiet;
    expect(yield* uploader.query(State.get(heard))).toEqual(["uploaded 1"]);
  }).pipe(Effect.scoped, Effect.provide(Logger.layer([]))),
);

breaks("C-i: a defect in one message does not end the connection for good, and somebody is told", () =>
  Effect.gen(function* () {
    const logged: Array<unknown> = [];
    yield* Effect.gen(function* () {
      const store = new Map();
      let buggy = true;
      const Buggy = Program.make("buggy", {
        take: Program.input({ payload: Said, says: [] }, function* ({ n }) {
          if (buggy) {
            buggy = false;
            throw new TypeError("undefined is not a function");
          }
          yield* State.update(heard, (all) => [...all, `take ${n}`]);
        }),
      });
      const sender = yield* start(Sender, "sender", store);
      const receiver = yield* start(Buggy, "buggy", store);
      yield* Process.connect(sender, receiver, { said: "take" });
      yield* sender.send.say({ n: 1 });
      yield* quiet;
      yield* sender.send.say({ n: 2 });
      yield* TestClock.adjust("1 hour");
      yield* quiet;
      expect([yield* receiver.query(State.get(heard)), logged.length > 0]).toEqual([["take 1", "take 2"], true]);
    }).pipe(Effect.scoped, Effect.provide(Logger.layer([Logger.make((entry) => void logged.push(entry.message))])));
  }),
);

class Asked extends Context.Service<Asked, { readonly pay: Effect.Effect<string> }>()("redteam/Asked") {}
breaks("C-j: Step.once under a message from a connection keeps its answer when the step is tried again", () =>
  Effect.gen(function* () {
    const store = new Map();
    let paid = 0;
    const paying = Layer.succeed(Asked, Asked.of({ pay: Effect.sync(() => `receipt ${++paid}`) }));
    const Payer = Program.make("payer", {
      take: Program.input({ payload: Said, says: [] }, function* ({ n }) {
        const receipt = yield* (yield* Asked).pay.pipe(Step.once("pay", Schema.String));
        yield* State.update(heard, (all) => [...all, `${n}: ${receipt}`]);
      }),
    });
    const sender = yield* start(Sender, "sender", store);
    const weather = calm();
    const payer = yield* start(Payer, "payer", store, { weather, layer: paying });
    weather.refuse = once((_, line) => line.includes('"_tag":"step"')); // the step's own line is refused once, after the answer
    yield* Process.connect(sender, payer, { said: "take" });
    yield* sender.send.say({ n: 1 });
    yield* quiet;
    yield* TestClock.adjust("1 second"); // the connection tries again
    yield* quiet;
    expect((yield* payer.query(State.get(heard))).length).toBe(1);
    expect(paid).toBe(1);
  }).pipe(Effect.scoped),
);

breaks("C-k: two live copies of the sender, each with its connection: nothing is lost", () =>
  Effect.gen(function* () {
    const store = new Map();
    const weather = { ...calm(), slow: true };
    const one = yield* start(Sender, "sender", store, { weather });
    const two = yield* start(Sender, "sender", store, { weather });
    const receiver = yield* start(Receiver, "receiver", store, { weather });
    yield* Process.connect(one, receiver, { said: "take" });
    // Copy `two` has no connection up yet: it was only just started by a second host.
    yield* two.send.say({ n: 1 }, { id: "a" });
    yield* Effect.flip(one.send.say({ n: 2 }, { id: "b" })); // conflict: `one` was behind
    yield* one.send.say({ n: 2 }, { id: "b" });
    yield* quiet;
    expect(yield* receiver.query(State.get(heard))).toEqual(["take 1", "take 2"]);
  }).pipe(Effect.scoped),
);

breaks("C-l: an event tag is renamed while a message of the old name still waits: it is delivered, or refused aloud", () =>
  Effect.gen(function* () {
    const logged: Array<unknown> = [];
    yield* Effect.gen(function* () {
      const store = new Map();
      yield* (yield* start(Sender, "sender", store)).send.say({ n: 1 }); // the receiver is down
      class Spoke extends Schema.TaggedClass<Spoke>()("spoke", { n: Schema.Int }) {}
      const Sender2 = Program.make("sender", {
        say: Program.input({ payload: N, says: [Spoke] }, function* ({ n }) {
          return new Spoke({ n });
        }),
      });
      const Receiver2 = Program.make("receiver", {
        take: Program.input({ payload: Spoke, says: [] }, function* ({ n }) {
          yield* State.update(heard, (all) => [...all, `take ${n}`]);
        }),
      });
      const receiver = yield* start(Receiver2, "receiver", store);
      yield* Process.connect(yield* start(Sender2, "sender", store), receiver, { spoke: "take" });
      yield* quiet;
      expect((yield* receiver.query(State.get(heard))).length + logged.length).toBeGreaterThan(0);
    }).pipe(Effect.scoped, Effect.provide(Logger.layer([Logger.make((entry) => void logged.push(entry.message))])));
  }),
);

it.effect("holds: one sender to two receivers, two senders to one receiver, with every end restarted at random", () =>
  Effect.gen(function* () {
    for (let seed = 1; seed <= 40; seed++) {
      let a = seed;
      const next = () => (a = (a * 48271) % 2147483647) / 2147483647;
      const store = new Map();
      const want: Record<string, Array<number>> = { s1: [], s2: [] };
      let n = 0;
      for (let life = 0; life < 6; life++)
        yield* Effect.gen(function* () {
          const weather = { ...calm(), slow: true };
          const senders = { s1: yield* start(Sender, "s1", store, { weather }), s2: yield* start(Sender, "s2", store, { weather }) };
          const r1 = yield* start(Receiver, "r1", store, { weather });
          const r2 = yield* start(Receiver, "r2", store, { weather });
          if (next() < 0.7) yield* Process.connect(senders.s1, r1, { said: "take" });
          if (next() < 0.7) yield* Process.connect(senders.s2, r1, { said: "take" });
          if (next() < 0.7) yield* Process.connect(senders.s1, r2, { said: "take" });
          for (let i = 0; i < 4; i++) {
            const from = next() < 0.5 ? "s1" : "s2";
            n += 1;
            want[from]!.push(n);
            yield* senders[from].send.say({ n });
          }
          // The scope closes here, with deliveries still under way: both ends stop at whatever moment they are in.
        }).pipe(Effect.scoped);
      yield* Effect.gen(function* () {
        const s1 = yield* start(Sender, "s1", store);
        const s2 = yield* start(Sender, "s2", store);
        const r1 = yield* start(Receiver, "r1", store);
        const r2 = yield* start(Receiver, "r2", store);
        yield* Process.connect(s1, r1, { said: "take" });
        yield* Process.connect(s2, r1, { said: "take" });
        yield* Process.connect(s1, r2, { said: "take" });
        yield* quiet;
        const got = (yield* r1.query(State.get(heard))).map((each) => Number(each.split(" ")[1]));
        expect(got.filter((each) => want["s1"]!.includes(each))).toEqual(want["s1"]);
        expect(got.filter((each) => want["s2"]!.includes(each))).toEqual(want["s2"]);
        expect((yield* r2.query(State.get(heard))).map((each) => Number(each.split(" ")[1]))).toEqual(want["s1"]);
      }).pipe(Effect.scoped);
    }
  }),
);
