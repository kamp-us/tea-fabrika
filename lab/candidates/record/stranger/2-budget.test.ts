import { Effect, Schema } from "effect";
import { expect, test } from "vitest";
import * as Undo from "../lib/Undo.ts";
import { Process, Program } from "../program/index.ts";
import { State } from "../state/index.ts";
import * as Budget from "./Budget.ts";
import { lab, mailHost, pass, tags } from "./host.ts";
import { Mailer, RemindersImpl } from "./Reminders.ts";

class Paid extends Schema.TaggedClass<Paid>()("paid", { cost: Schema.Finite, left: Schema.Finite }) {}
const total = State.make("total", { schema: Schema.Finite, defaultValue: () => 0 });
const money = Budget.make("money", { perDay: 10 });
const undo = Undo.make("shop");
const Shop = Program.make("shop", {
  inputs: { pay: { cost: Schema.Finite } },
  events: [Paid],
  error: Budget.BudgetSpent,
}).pipe(Program.include(Undo.Protocol));
const ShopImpl = Program.implement(Shop, {
  uses: [total, money, undo],
  handlers: {
    pay: Effect.fnUntraced(function* ({ cost }) {
      yield* Budget.spend(money, cost);
      yield* State.update(total, (n) => n + cost);
      return new Paid({ cost, left: yield* Budget.left(money) });
    }),
    ...undo.handlers,
  },
});

test("each use costs, over restarts, and a new day starts full", () =>
  lab(Effect.gen(function* () {
    const open = Process.make(ShopImpl, { id: "shop" });
    yield* Effect.scoped(Effect.gen(function* () {
      const shop = yield* open;
      expect(yield* shop.send("pay", { cost: 6 })).toMatchObject([{ left: 4 }]);
    }));
    const shop = yield* open;
    const refused = yield* Effect.flip(shop.send("pay", { cost: 5 }));
    expect(refused).toMatchObject({ _tag: "BudgetSpent", left: 4, again: 86_400_000 });
    expect(yield* shop.send("pay", { cost: 4 })).toMatchObject([{ left: 0 }]);
    yield* pass("24 hours");
    expect(yield* shop.send("pay", { cost: 10 })).toMatchObject([{ left: 0 }]);
  }), mailHost()));

test("undo takes back the total and not the budget, and redo does not pay again", () =>
  lab(Effect.gen(function* () {
    const shop = yield* Process.make(ShopImpl, { id: "shop" });
    yield* shop.send("pay", { cost: 6 });
    yield* shop.send("undo", {});
    expect(yield* shop.query(State.get(total))).toBe(0);
    expect(yield* shop.query(Budget.left(money))).toBe(4);
    yield* shop.send("redo", {});
    expect(yield* shop.query(State.get(total))).toBe(6);
    expect(yield* shop.query(Budget.left(money))).toBe(4);
  }), mailHost()));

test("at most 5 mails a day: the rest go out the next day, over a restart", () => {
  const host = mailHost();
  const open = Process.make(RemindersImpl({ every: "1 minute" }), { id: "reminders" });
  return lab(Effect.gen(function* () {
    yield* Effect.scoped(Effect.gen(function* () {
      const process = yield* open;
      for (let n = 1; n <= 7; n++) yield* process.send("remind", { text: `r${n}`, at: 1_000 });
      yield* pass("5 minutes");
      expect(host.texts()).toEqual(["r1", "r2", "r3", "r4", "r5"]);
    }));
    const process = yield* open;
    yield* pass("5 minutes");
    expect(host.texts()).toHaveLength(5);
    yield* process.send("undo", {}); // r7 is still waiting
    yield* pass("24 hours");
    expect(host.texts()).toEqual(["r1", "r2", "r3", "r4", "r5", "r6"]);
    expect((yield* tags(process)).filter((tag) => tag === "reminded")).toHaveLength(6);
  }), host);
});

test("the limit is on what is asked for, not on what goes out: a kill before midnight lets 10 go out after it", () => {
  const host = mailHost();
  const open = Process.make(RemindersImpl({ every: "1 minute" }), { id: "reminders" });
  return lab(Effect.gen(function* () {
    yield* Effect.scoped(Effect.gen(function* () {
      const process = yield* open;
      for (let n = 1; n <= 10; n++) yield* process.send("remind", { text: `r${n}`, at: 1_000 });
      yield* pass("1 minute");
    })).pipe(Effect.provideService(Mailer, Mailer.of({ send: () => Effect.never })));
    yield* pass("24 hours");
    yield* open;
    yield* pass("2 minutes");
    expect(host.texts()).toHaveLength(10);
  }), host);
});
