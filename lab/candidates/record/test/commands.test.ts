/** Outside work and time. */
import { it } from "@effect/vitest";
import { Context, Effect, Logger, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import * as Every from "../lib/Every.ts";
import * as Undo from "../lib/Undo.ts";
import { Change, Watch, WatchImpl, Worktree, WorktreeError } from "../programs/Watch.ts";
import { Command, Process, Program } from "../program/index.ts";
import { State, Store } from "../state/index.ts";
import { life, once, quiet } from "./kit.ts";

class Paid extends Schema.TaggedClass<Paid>()("paid", { receipt: Schema.String }) {}
class Declined extends Schema.TaggedClass<Declined>()("declined", {}) {}
class Refusal extends Schema.TaggedError<Refusal>()("Refusal", {}) {}
class Bank extends Context.Service<Bank, { readonly pay: (key: string) => Effect.Effect<string, Refusal> }>()("test/Bank") {}

const receipts = State.make("receipts", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const Shop = Program.make("shop", { inputs: { buy: {}, look: {} }, events: [Paid, Declined] });
const shop = (take: (receipt: string) => void = () => undefined) => {
  const pay = Command.make("pay", {
    payload: {},
    success: Schema.String,
    error: Refusal,
    run: (_, { id }) => Bank.use((bank) => bank.pay(id)),
    onSuccess: Effect.fnUntraced(function* (receipt) {
      take(receipt);
      yield* State.update(receipts, (all) => [...all, receipt]);
      return new Paid({ receipt });
    }),
    onFailure: () => Effect.succeed(new Declined()),
  });
  return Program.implement(Shop, {
    uses: [receipts, pay],
    handlers: { buy: () => Effect.as(Command.request(pay, {}), []), look: () => Effect.succeed([]) },
  });
};
const bank = (pay: (key: string) => Effect.Effect<string, Refusal>) => Effect.provideService(Bank, Bank.of({ pay }));
const said = (process: Process.Any) => Effect.map(Stream.runCollect(process.events()), (all) => all.map(({ event }) => event._tag));
const silent = Effect.provide(Logger.layer([]));

it.effect("T5, law 2, C-j: killed at each append of an ask, sent again: paid once in effect, and never again once it was kept", () =>
  Effect.gen(function* () {
    const windows: Array<number> = [];
    for (const [side, at] of [["before", 1], ["after", 1], ["before", 2], ["after", 2]] as const) {
      const disk = new Store.Disk();
      const asked: Array<string> = [];
      const pay = (key: string) => Effect.sync(() => (asked.push(key), `receipt ${asked.length}`));
      // A kill is an append that never answers, and a life that ends there.
      let count = 0;
      const store = Store.makeMemory(disk);
      const killing = Store.Store.of({ ...store, append: (journal, entry) => Effect.suspend(() => {
        count++;
        if (count > at) return Effect.never;
        if (count < at) return store.append(journal, entry);
        return side === "before" ? Effect.never : Effect.andThen(store.append(journal, entry), Effect.never);
      }) });
      yield* Effect.scoped(Effect.gen(function* () {
        const process = yield* Process.make(shop(), { id: "shop" });
        yield* Effect.forkScoped(process.ask("buy", {}, { id: "m1" }));
        yield* quiet;
      })).pipe(bank(pay), Effect.provideService(Store.Store, killing));
      // The life after it: the sender never got an answer, so it asks again.
      for (let again = 0; again < 2; again++)
        yield* life(disk, Effect.gen(function* () {
          const process = yield* Process.make(shop(), { id: "shop" });
          expect(yield* process.ask("buy", {}, { id: "m1" })).toMatchObject([{ _tag: "paid" }]);
          expect((yield* process.query(State.get(receipts))).length).toBe(1);
        })).pipe(bank(pay));
      expect(new Set(asked).size).toBe(1); // every ask carries the same key, so the bank can tell
      windows.push(asked.length);
    }
    // Only a kill between the answer and its record asks twice. Nothing on this side of the bank can close that.
    expect(windows).toEqual([1, 1, 2, 1]);
  }));

it.effect("a typed failure of the host is an answer; a defect, or an answer that does not fit, is tried again with an error in the log", () =>
  Effect.gen(function* () {
    let asked = 0;
    const pay = () => Effect.suspend((): Effect.Effect<string, Refusal> => {
      asked++;
      if (asked === 1) return Effect.fail(new Refusal());
      if (asked === 2) return Effect.die(new Error("a hiccup"));
      if (asked === 3) return Effect.interrupt;
      return Effect.succeed(asked === 4 ? (404 as never) : "receipt");
    });
    yield* life(new Store.Disk(), Effect.gen(function* () {
      const process = yield* Process.make(shop(), { id: "shop" });
      expect(yield* process.ask("buy", {})).toMatchObject([{ _tag: "declined" }]);
      yield* process.send("buy", {});
      for (let n = 0; n < 4; n++) {
        yield* quiet;
        yield* TestClock.adjust("10 seconds");
      }
      yield* quiet;
      expect([asked, yield* said(process)]).toEqual([5, ["declined", "paid"]]);
    })).pipe(bank(pay), silent);
  }));

it.effect("sql: an answer whose step dies is kept, and fixed code takes it without asking again", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    let asked = 0;
    const pay = () => Effect.sync(() => `receipt ${++asked}`);
    const broken = shop(() => {
      throw new TypeError("undefined is not a function");
    });
    yield* life(disk, Effect.gen(function* () {
      yield* (yield* Process.make(broken, { id: "shop" })).send("buy", {});
      yield* quiet;
      yield* TestClock.adjust("1 minute");
      yield* quiet;
    })).pipe(bank(pay), silent);
    yield* life(disk, Effect.gen(function* () {
      const process = yield* Process.make(shop(), { id: "shop" });
      yield* quiet;
      expect([asked, yield* process.query(State.get(receipts)), yield* process.waiting]).toEqual([1, ["receipt 1"], []]);
    })).pipe(bank(pay));
  }));

it.effect("law 2: a step that fails asks for nothing, and one that was refused by the store asks once", () =>
  Effect.gen(function* () {
    let asked = 0;
    yield* life(new Store.Disk(), Effect.gen(function* () {
      const process = yield* Process.make(shop(), { id: "shop" });
      yield* Effect.flip(process.send("buy", {}, { id: "1" }));
      yield* quiet;
      expect(asked).toBe(0);
      yield* process.ask("buy", {}, { id: "1" });
      expect(asked).toBe(1);
    }), { refuse: once() }).pipe(bank(() => Effect.sync(() => `receipt ${++asked}`)));
  }));

it.effect("T11: a host that takes a minute holds up nothing but its own queue", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const process = yield* Process.make(shop(), { id: "shop" });
    yield* process.send("buy", {});
    yield* quiet;
    expect(yield* process.send("look", {})).toEqual([]);
    expect(yield* process.waiting).toEqual(["pay"]);
    yield* TestClock.adjust("1 minute");
    yield* quiet;
    expect(yield* said(process)).toEqual(["paid"]);
  })).pipe(bank(() => Effect.as(Effect.sleep("1 minute"), "slow"))));

// Watch, whose host is asked outside the step.
const worktree = (changes: Effect.Effect<ReadonlyArray<Change>, WorktreeError>) => Effect.provideService(Worktree, Worktree.of({ changes: () => changes }));
const watch = (every: "30 seconds" | "5 minutes" = "30 seconds") => Process.make(WatchImpl({ folder: "repo", every }), { id: "watch" });
const change = (word: string) => [new Change({ path: "a", change: word })];
const pass = (seconds: number) => Effect.forEach(Array.from({ length: seconds }), () => Effect.andThen(TestClock.adjust("1 second"), quiet), { discard: true });
const words = (process: Process.Process<typeof Watch, any>) => Effect.map(Stream.runCollect(process.events()), (all) => all.map(({ event }) => (event as any).change ?? event._tag));

it.effect("P1, sql: a look that takes longer than the interval never tells old news as new", () =>
  Effect.gen(function* () {
    let asked = 0;
    const slow = Effect.suspend(() => {
      const mine = ++asked;
      const seen = change(mine === 1 ? "v1" : "v2");
      return Effect.as(Effect.sleep(mine === 1 ? "20 seconds" : "1 second"), seen);
    });
    const program = Process.make(WatchImpl({ folder: "repo", every: "5 seconds" }), { id: "watch" });
    yield* life(new Store.Disk(), Effect.gen(function* () {
      const process = yield* program;
      yield* pass(40);
      expect(yield* words(process)).toEqual(["v1", "v2"]);
    })).pipe(worktree(slow));
  }));

it.effect("T12, service, sql, workflow, atom: no failure of the host, of any kind, ends the clock", () =>
  Effect.gen(function* () {
    let asked = 0;
    const host = Effect.suspend((): Effect.Effect<ReadonlyArray<Change>, WorktreeError> => {
      asked++;
      if (asked === 2) return Effect.die(new Error("a hiccup"));
      if (asked === 3) return Effect.fail(new WorktreeError({ message: "away" }));
      if (asked === 4) return Effect.succeed([{ path: "", change: "" } as Change]);
      return Effect.succeed(change(`c${asked}`));
    });
    yield* life(new Store.Disk(), Effect.gen(function* () {
      const process = yield* watch();
      yield* pass(125);
      expect(yield* words(process)).toEqual(["c1", "failed", "c5", "c6", "c7"]);
    })).pipe(worktree(host), silent);
  }));

it.effect("T12: over restarts at any moment the clock neither runs early nor forgets, and missed time is one look", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const times: Array<number> = [];
    let now = 0;
    const host = Effect.sync(() => (times.push(now), change("c1")));
    for (const seconds of [10, 7, 30, 1, 20, 90, 0, 3]) {
      yield* life(disk, Effect.gen(function* () {
        yield* watch();
        yield* quiet;
        for (let n = 0; n < seconds; n++) {
          now++;
          yield* pass(1);
        }
      })).pipe(worktree(host));
      now += 2;
      yield* TestClock.adjust("2 seconds"); // it is down
    }
    now += 200;
    yield* TestClock.adjust("200 seconds");
    yield* life(disk, Effect.andThen(watch(), quiet)).pipe(worktree(host));
    expect(times.slice(0, 3)).toEqual([0, 30, 60]);
    const gaps = times.slice(1).map((at, i) => at - times[i]!);
    expect(gaps.slice(0, -1).every((gap) => gap >= 30 && gap <= 33)).toBe(true);
    expect(gaps.at(-1)).toBeGreaterThan(200 - 30);
  }));

it.effect("workflow: an interval made shorter is short at once, and one old wait never adds a second clock", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    let asked = 0;
    const host = Effect.sync(() => (asked++, change("c1")));
    yield* life(disk, Effect.andThen(watch("5 minutes"), quiet)).pipe(worktree(host));
    expect(asked).toBe(1);
    yield* life(disk, Effect.andThen(watch(), pass(65))).pipe(worktree(host));
    expect(asked).toBe(3);
    yield* life(disk, Effect.gen(function* () {
      const process = yield* watch();
      yield* pass(300);
      expect(asked).toBe(13);
      expect(yield* process.waiting).toEqual(["Every/poll"]);
    })).pipe(worktree(host));
  }));

it.effect("service: two live copies of Watch tell each change once, and when one stops the other goes on", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    let asked = 0;
    const host = Effect.sync(() => change(`c${Math.floor(++asked / 4)}`));
    yield* life(disk, Effect.gen(function* () {
      const stays = yield* watch();
      yield* Effect.scoped(Effect.andThen(watch(), pass(100)));
      const before = (yield* words(stays)).length;
      yield* pass(200);
      const told = yield* words(stays);
      expect(new Set(told).size).toBe(told.length);
      expect(told.length).toBeGreaterThan(before);
    })).pipe(worktree(host));
  }));

it.effect("U1, U2, U-d, atom, service: undo beside a timer: the clock goes on, never spins, and nothing is told twice", () =>
  Effect.gen(function* () {
    let ticks = 0;
    const seen = State.make("seen", { schema: Schema.Array(Schema.Int), defaultValue: () => [] });
    const text = State.make("text", { schema: Schema.String, defaultValue: () => "" });
    const undo = Undo.make("n");
    const beat = Every.make("beat", "10 seconds", Effect.as(State.update(seen, (all) => [...all, ++ticks]), []));
    const P = Program.make("p", { inputs: { type: { text: Schema.String } } }).pipe(Program.include(Undo.Protocol));
    const impl = Program.implement(P, { uses: [seen, text, undo, beat], handlers: { type: (now) => Effect.as(State.set(text, now.text), []), ...undo.handlers } });
    yield* life(new Store.Disk(), Effect.gen(function* () {
      const process = yield* Process.make(impl, { id: "p" });
      yield* process.send("type", { text: "one" });
      yield* pass(15); // a tick lands after what the person did
      expect(yield* process.send("undo", {})).toMatchObject([{ _tag: "undone", input: "type" }]);
      yield* pass(20);
      expect(yield* process.query(Effect.all([State.get(text), State.get(seen)]))).toEqual(["", [1, 2, 3, 4]]);
      expect(yield* process.send("redo", {})).toMatchObject([{ _tag: "redone" }]);
      expect(yield* process.query(State.get(text))).toBe("one");
    }));
  }));


it.effect("service, workflow: two live copies both ask, and the first answer stands: one step, one event, one receipt", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const asked: Array<string> = [];
    let answer = (_: string) => {};
    const slow = (key: string) => Effect.callback<string>((resume) => {
      asked.push(key);
      const last = answer;
      answer = (receipt) => (last(receipt), resume(Effect.succeed(`${receipt} ${asked.length}`)));
    });
    yield* Effect.gen(function* () {
      const one = yield* Process.make(shop(), { id: "shop" });
      const two = yield* Process.make(shop(), { id: "shop" });
      yield* one.send("buy", {});
      yield* pass(2);
      expect(asked).toEqual([asked[0], asked[0]]); // two calls, one id
      answer("receipt");
      yield* pass(2);
      for (const copy of [one, two]) expect(yield* copy.query(State.get(receipts))).toHaveLength(1);
      expect(yield* said(one)).toEqual(["paid"]);
    }).pipe(bank(slow));
  })));

it.effect("a host that keeps dying is asked less and less often, and never forgotten", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    let asked = 0;
    let well = false;
    yield* Effect.gen(function* () {
      const process = yield* Process.make(shop(), { id: "shop" });
      yield* process.send("buy", {});
      for (let n = 0; n < 12; n++) yield* pass(10);
      expect(asked).toBeGreaterThan(4);
      expect(asked).toBeLessThan(9); // after 0, 1, 3, 7, 15, 31, 63 seconds
      well = true;
      for (let n = 0; n < 10; n++) yield* pass(10);
      expect(yield* said(process)).toEqual(["paid"]);
    }).pipe(bank(() => Effect.suspend(() => (asked++, well ? Effect.succeed("receipt") : Effect.die("the bank is down")))), silent);
  })));

it.effect("today's product: the host refuses a whole step for what it asks, and the program cannot catch it", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    let open = false;
    const paid: Array<string> = [];
    yield* Effect.gen(function* () {
      const tries = State.make("tries", { schema: Schema.Int, defaultValue: () => 0 });
      const pay = ({ to }: { readonly to: string }) => Bank.use((bank) => Effect.orDie(bank.pay(to)));
      const then = Command.make("then", { payload: { to: Schema.String }, success: Schema.String, run: pay, onSuccess: () => Effect.succeed([]) });
      const call = Command.make("call", { payload: { to: Schema.String }, success: Schema.String, run: pay, onSuccess: () => Effect.as(Command.request(then, { to: "b" }), []) });
      const Caller = Program.make("caller", { inputs: { call: { to: Schema.String }, count: {} } });
      const impl = Program.implement(Caller, {
        uses: [tries, call, then],
        handlers: {
          call: ({ to }) => Effect.andThen(State.update(tries, (n) => n + 1), Command.request(call, { to })).pipe(Effect.catchCause(() => Effect.void), Effect.as([])),
          count: () => Effect.as(State.update(tries, (n) => n + 1), []),
        },
      });
      const process = yield* Process.make(impl, { id: "p", permit: ({ requests }) => (!open && requests.some((each) => (each.payload as { to: string }).to === "b") ? "not to b" : undefined) });
      expect(yield* Effect.flip(process.send("call", { to: "b" }))).toMatchObject({ _tag: "Denied", reason: "not to b" });
      expect(process.journal.head()).toBe(0);
      yield* process.send("count", {});
      // An answer whose step asks for what is not allowed is held. The world is not asked again.
      yield* process.send("call", { to: "a" });
      yield* pass(8);
      expect([paid, yield* process.waiting, yield* process.query(State.get(tries))]).toEqual([["a"], ["call"], 2]);
      open = true;
      yield* pass(20);
      expect([paid, yield* process.waiting]).toEqual([["a", "b"], []]);
    }).pipe(bank((to) => Effect.sync(() => (paid.push(to), to))), silent);
  })));

it.effect("is a typed failure final for its message id? It is as if never sent. A refusal that must stand is an event", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    class Refused extends Schema.TaggedClass<Refused>()("refused", {}) {}
    const Door = Program.make("door", { inputs: { fail: {}, answer: {}, unlock: {} }, events: [Refused], error: Schema.Literal("locked") });
    const locked = State.make("locked", { schema: Schema.Boolean, defaultValue: () => true });
    const impl = Program.implement(Door, {
      uses: [locked],
      handlers: {
        fail: () => Effect.flatMap(State.get(locked), (shut) => (shut ? Effect.fail("locked" as const) : Effect.succeed([]))),
        answer: () => Effect.map(State.get(locked), (shut) => (shut ? new Refused() : [])),
        unlock: () => Effect.as(State.set(locked, false), []),
      },
    });
    const door = yield* Process.make(impl, { id: "door" });
    expect(yield* Effect.flip(door.send("fail", {}, { id: "a" }))).toBe("locked");
    expect(yield* door.send("answer", {}, { id: "b" })).toMatchObject([{ _tag: "refused" }]);
    yield* door.send("unlock", {});
    expect(yield* door.send("fail", {}, { id: "a" })).toEqual([]);
    expect(yield* door.send("answer", {}, { id: "b" })).toMatchObject([{ _tag: "refused" }]);
  })));
