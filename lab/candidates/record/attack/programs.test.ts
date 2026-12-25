/** Attacks on programs: commands, events, waiting, clocks. */
import { it } from "@effect/vitest";
import { Cause, Clock, Duration, Effect, Exit, Fiber, Logger, Schema, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import * as Every from "../lib/Every.ts";
import * as RateLimit from "../lib/RateLimit.ts";
import { Command, Process, Program } from "../program/index.ts";
import { State, Store } from "../state/index.ts";
import { life, makeStore, quiet } from "../test/kit.ts";

const log = State.make("log", { schema: Schema.Array(Schema.String), defaultValue: () => [] as Array<string> });
/** A command that says in `ran` which code did the work. */
const job = <const N extends string>(name: N, ran: Array<string>, run: Effect.Effect<void> = Effect.void) =>
  Command.make(name, {
    payload: { n: Schema.Int }, success: Schema.Void,
    run: ({ n }) => Effect.andThen(Effect.sync(() => void ran.push(`${name} ${n}`)), run),
    onSuccess: () => Effect.succeed([]),
  });
const asker = (uses: ReadonlyArray<any>, handlers: Record<string, any>, rest: object = {}, events: ReadonlyArray<any> = []) =>
  Program.implement(Program.make("p", { inputs: Object.fromEntries(Object.keys(handlers).map((name) => [name, { n: Schema.Int }])), events }), { uses, handlers, ...rest } as any) as Program.Implementation<any, any, never>;
const asks = (command: any) => ({ n }: any) => Effect.as(Command.request(command, { n }), []) as any;
const open = (impl: Program.Implementation<any, any, never>, rest: object = {}) => Process.make(impl, { id: "p", ...rest }) as Effect.Effect<Process.Process<any, any>, any, any>;
/** What an effect came to, or "still waiting" after a good while of real turns and an hour of test time. */
const settles = (effect: Effect.Effect<any, any>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkDetach(effect);
    for (let i = 0; i < 60; i++) { yield* quiet; yield* TestClock.adjust("1 minute"); }
    const exit = fiber.pollUnsafe();
    yield* Fiber.interrupt(fiber);
    return exit === undefined ? "still waiting" : "settled";
  });

it.effect("a renamed command whose old name is taken by a new one: the kept request goes to the renamed one, or the code is refused", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const ran: Array<string> = [];
    const pay = job("pay", [], Effect.never);
    yield* life(disk, Effect.flatMap(open(asker([pay], { go: asks(pay) })), (p) => p.send("go", { n: 1 })));
    // `pay` is `charge` today, and `pay` is something new.
    const exit = yield* Effect.exit(Effect.suspend(() => {
      const [charge, other] = [job("charge", ran), job("pay", ran)];
      return life(disk, Effect.andThen(open(asker([charge, other], { go: asks(other) }, { renamed: { pay: "charge" } })), quiet));
    }));
    expect(Exit.isFailure(exit) ? ["charge 1"] : ran).toEqual(["charge 1"]);
  }));

it.effect("a retired command that is used again: its requests are not thrown away at the next start", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const ran: Array<string> = [];
    // For a state, `retired` and `uses` with one name throw when the program is made. That would do here too.
    const exit = yield* Effect.exit(Effect.gen(function* () {
      const slow = job("look", [], Effect.never);
      yield* life(disk, Effect.flatMap(open(asker([slow], { go: asks(slow) }, { retired: ["look"] })), (p) => p.send("go", { n: 1 })));
      const look = job("look", ran);
      yield* life(disk, Effect.andThen(open(asker([look], { go: asks(look) }, { retired: ["look"] })), quiet));
    }));
    expect(Exit.isFailure(exit) ? ["look 1"] : ran).toEqual(["look 1"]);
  }));

it.effect("Command.waiting also tells of requests kept under the command's old name", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const [old, now] = [job("look", [], Effect.never), job("scan", [], Effect.never)];
    yield* life(disk, Effect.flatMap(open(asker([old], { go: asks(old) })), (p) => p.send("go", { n: 1 })));
    let seen: ReadonlyArray<unknown> = [];
    const impl = asker([now], { go: () => Effect.map(Command.waiting(now), (all) => ((seen = all), [])) }, { renamed: { look: "scan" } });
    yield* life(disk, Effect.flatMap(open(impl), (p) => p.send("go", { n: 2 })));
    expect(seen).toEqual([{ n: 1 }]);
  }));

it.effect("a start that is refused changes nothing: the request of a retired command is still there", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const [a, b] = [job("a", [], Effect.never), job("b", [], Effect.never)];
    yield* life(disk, Effect.flatMap(open(asker([a, b], { go: asks(a), do: asks(b) })), (p) => Effect.andThen(p.send("go", { n: 1 }), p.send("do", { n: 1 }))));
    const before = JSON.stringify([...disk.records]);
    const exit = yield* Effect.exit(life(disk, open(asker([], { go: () => Effect.succeed([]) }, { retired: ["a"] }))));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify([...disk.records])).toBe(before);
  }));

it.effect("an old event name that is used again: a new event is never read as another one", () =>
  Effect.gen(function* () {
    class Saved extends Schema.TaggedClass<Saved>()("saved", { n: Schema.Int }) {}
    class Kept extends Schema.TaggedClass<Kept>()("kept", { n: Schema.Int }) {}
    const seen = yield* Effect.exit(Effect.suspend(() => {
      const impl = Program.implement(Program.make("p", { inputs: { go: { n: Schema.Int } }, events: [Saved, Kept], renamedEvents: { saved: "kept" } }), {
        uses: [], handlers: { go: ({ n }) => Effect.succeed(new Saved({ n })) },
      });
      return life(new Store.Disk(), Effect.gen(function* () {
        const p = yield* Process.make(impl, { id: "p" });
        const said = yield* p.send("go", { n: 1 });
        const read = yield* Stream.runCollect(p.events());
        return [said[0]!._tag, read[0]!.event._tag];
      }));
    }));
    // Refused when the program is made, or read as what it was.
    expect(Exit.isFailure(seen) ? ["saved", "saved"] : seen.value).toEqual(["saved", "saved"]);
  }));

it.effect("two events with one tag are refused when the program is made, or both are kept whole", () =>
  Effect.gen(function* () {
    const Mine = Schema.TaggedStruct("done", { n: Schema.Int, by: Schema.String });
    const Theirs = Schema.TaggedStruct("done", { n: Schema.Int });
    const seen = yield* Effect.exit(Effect.suspend(() => {
      const program = Program.make("p", { inputs: { go: {} }, events: [Mine] }).pipe(Program.include(Program.make("lib", { inputs: {}, events: [Theirs] })));
      const impl = Program.implement(program, { uses: [], handlers: { go: () => Effect.succeed(Mine.make({ n: 1, by: "me" })) } });
      return life(new Store.Disk(), Effect.flatMap(Process.make(impl, { id: "p" }), (p) => Effect.andThen(p.send("go", {}), Stream.runCollect(p.events()))));
    }));
    expect(Exit.isFailure(seen) ? "refused" : seen.value[0]!.event).toSatisfy((it: any) => it === "refused" || it.by === "me");
  }));

it.effect("a request of old code that this running copy does not know: somebody is told", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const logged: Array<unknown> = [];
    const [known, fresh] = [job("known", []), job("fresh", [], Effect.never)];
    yield* life(disk, Effect.gen(function* () {
      const old = yield* open(asker([known], { go: asks(known) }));
      // Another copy with a command this one does not have asks for it, and stops.
      yield* Effect.scoped(Effect.flatMap(open(asker([known, fresh], { go: asks(fresh) })), (p) => p.send("go", { n: 1 }, { id: "m" })));
      const ask = yield* settles(old.ask("go", { n: 1 }, { id: "m" }));
      expect([ask, logged.length > 0]).not.toEqual(["still waiting", false]);
    })).pipe(Effect.provide(Logger.layer([Logger.make((entry) => void logged.push(entry.message))])));
  }));

it.effect("`ask` fails, and does not wait for ever, when its process is refused on the way", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const slow = job("slow", [], Effect.never);
    const v1 = State.make("v", { schema: Schema.Int });
    const v2 = State.make("v", { schema: Schema.Int, migrate: [(n: number) => n] });
    yield* life(disk, Effect.gen(function* () {
      const old = yield* open(asker([slow, v1], { go: asks(slow) }));
      const ask = yield* Effect.forkDetach(old.ask("go", { n: 1 }) as Effect.Effect<any, any>);
      yield* quiet;
      const young = yield* open(asker([slow, v2], { go: () => Effect.as(State.set(v2, 1), []) }));
      yield* young.send("go", { n: 2 });
      expect(yield* settles(Fiber.join(ask))).toBe("settled");
    }));
  }));

it.effect("`ask` ends when its process stops", () =>
  Effect.gen(function* () {
    const slow = job("slow", [], Effect.never);
    const scope = yield* Scope.make();
    const p = (yield* open(asker([slow], { go: asks(slow) })).pipe(Effect.provideService(Scope.Scope, scope), Effect.provideService(Store.Store, makeStore(new Store.Disk())))) as Process.Process<any, any>;
    const ask = yield* Effect.forkDetach(p.ask("go", { n: 1 }) as Effect.Effect<any, any>);
    yield* quiet;
    yield* Scope.close(scope, Exit.void);
    expect(yield* settles(Fiber.join(ask))).toBe("settled");
  }));

it.effect("a clock that is set back an hour does not stop a ten second timer for an hour", () =>
  Effect.gen(function* () {
    const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
    const every = Every.make("tick", "10 seconds", Effect.as(State.update(count, (n) => n + 1), []));
    const real = yield* Clock.Clock;
    let back = 0;
    // The test clock, with a wall time that can be set back. Sleeps go on as they do on a real machine.
    const clock: Clock.Clock = {
      currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe() - back,
      currentTimeMillis: Effect.sync(() => real.currentTimeMillisUnsafe() - back),
      currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe(),
      currentTimeNanos: real.currentTimeNanos,
      sleep: (duration: Duration.Duration) => real.sleep(duration),
    } as any;
    yield* TestClock.adjust("2 hours");
    yield* life(new Store.Disk(), Effect.gen(function* () {
      const p = yield* open(asker([count, every], { go: () => Effect.succeed([]) }));
      const pass = Effect.gen(function* () { for (let i = 0; i < 60; i++) { yield* Effect.provideService(TestClock.adjust("1 second"), Clock.Clock, real); yield* quiet; } });
      yield* pass;
      const before = (yield* p.query(State.get(count))) as number;
      expect(before).toBeGreaterThanOrEqual(5);
      back = 3_600_000;
      yield* pass;
      expect((yield* p.query(State.get(count))) as number).toBeGreaterThan(before + 1);
    })).pipe(Effect.provideService(Clock.Clock, clock));
  }));

it.effect("a repeated id is one step also after the input got a field with a default", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const make = (payload: any) =>
      Program.implement(Program.make("p", { inputs: { add: payload } }), { uses: [log], handlers: { add: ({ text }: any) => Effect.as(State.update(log, (all) => [...all, text]), []) } } as any) as Program.Implementation<any, any, never>;
    const old = { text: Schema.String };
    const now = { text: Schema.String, pinned: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))) };
    yield* life(disk, Effect.flatMap(open(make(old)), (p) => p.send("add", { text: "tea" }, { id: "m" })));
    // The sender did not hear the answer, and sends the same message again, to the new code.
    const message = Schema.decodeUnknownSync(Schema.Struct(now))({ text: "tea" });
    const exit = yield* Effect.exit(life(disk, Effect.flatMap(open(make(now)), (p) => p.send("add", message, { id: "m" }))));
    expect(Exit.isFailure(exit) ? Cause.pretty(exit.cause).slice(0, 80) : "one step").toBe("one step");
  }));

it.effect("a request whose payload this running copy cannot read: somebody is told", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const logged: Array<unknown> = [];
    const old = job("work", []);
    const young = Command.make("work", { payload: { n: Schema.String }, success: Schema.Void, run: () => Effect.never, onSuccess: () => Effect.succeed([]) });
    yield* life(disk, Effect.gen(function* () {
      const p = yield* open(asker([old], { go: asks(old) }));
      yield* Effect.scoped(Effect.flatMap(open(asker([young], { go: () => Effect.as(Command.request(young, { n: "x" }), []) })), (p) => p.send("go", { n: 1 }, { id: "m" })));
      const ask = yield* settles(p.ask("go", { n: 1 }, { id: "m" }));
      expect([ask, logged.length > 0]).not.toEqual(["still waiting", false]);
    })).pipe(Effect.provide(Logger.layer([Logger.make((entry) => void logged.push(entry.message))])));
  }));

it.effect("a rate limit whose clock was a year ahead once does not refuse for a year", () =>
  Effect.gen(function* () {
    const limit = RateLimit.make("l", { limit: 1, window: "1 minute" });
    const impl = asker([limit], { go: () => Effect.as(RateLimit.take(limit), []) }, {}, []);
    const program = { ...impl, program: { ...impl.program, error: RateLimit.RateLimited } } as typeof impl;
    const disk = new Store.Disk();
    // One life with a wrong clock, then one a day later by the right clock.
    yield* life(disk, Effect.andThen(TestClock.setTime(365 * 86_400_000), Effect.flatMap(open(program), (p) => p.send("go", { n: 1 }))));
    const exit = yield* Effect.exit(life(disk, Effect.andThen(TestClock.setTime(86_400_000), Effect.flatMap(open(program), (p) => p.send("go", { n: 2 })))));
    expect(Exit.isFailure(exit) ? String(exit.cause) : "taken").toBe("taken");
  }));
