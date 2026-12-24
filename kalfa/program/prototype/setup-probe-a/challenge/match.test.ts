// Asks 1, 2 and 7: which odd handlers does the real bind take, and does any author code run on implement, inspect or bind?
import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Effect } from "effect";

import { implementGiven, privately } from "../lib.ts";
import { ok, pair, twin } from "../small.ts";
import { bind, run, said } from "./kit.ts";

const forms: Record<string, (table: any, D?: any) => unknown> = {
  today: (table, D = pair) => Program.implement(D, table),
  given: (table, D = pair) => implementGiven(D, Effect.succeed("USE"), table as never),
  // A `yield` table goes to today's `implement` untouched, but for `ok`, which reads the private value.
  yield: (table, D = pair) => {
    const mine = privately(Effect.succeed("USE"));
    const inputs = table === undefined ? undefined : Object.getOwnPropertyDescriptor(table, "inputs")?.value;
    const reads = typeof inputs === "object" && inputs !== null && Object.getPrototypeOf(inputs) === Object.prototype && !Object.isFrozen(inputs);
    if (reads && Object.getOwnPropertyDescriptor(inputs, "first")?.value === ok)
      Object.defineProperty(inputs, "first", { value: () => Effect.asVoid(mine), enumerable: true, configurable: true });
    return Program.implement(D, table);
  },
};
let ran: Array<string> = [];
const note = (what: string) => ran.push(what);
const sym = Symbol("s");
class Klass { constructor() { note("class"); } }
const trapped = (target: object, name: string) =>
  new Proxy(target, {
    get: (t, k, r) => (note(`${name}.get ${String(k)}`), Reflect.get(t, k, r)),
    ownKeys: (t) => (note(`${name}.ownKeys`), Reflect.ownKeys(t)),
    getOwnPropertyDescriptor: (t, k) => (note(`${name}.desc ${String(k)}`), Reflect.getOwnPropertyDescriptor(t, k)),
    has: (t, k) => (note(`${name}.has`), Reflect.has(t, k)),
    getPrototypeOf: (t) => (note(`${name}.proto`), Reflect.getPrototypeOf(t)),
  });

const two = (second: unknown, more: object = {}) => ({ inputs: { first: ok, second }, ...more });
const tables: Record<string, () => any> = {
  good: () => two(ok),
  "undefined table": () => undefined,
  "null inputs": () => ({ inputs: null }),
  "inputs is a function": () => ({ inputs: Object.assign(() => 1, { first: ok, second: ok }) }),
  "inputs is a getter": () => ({ get inputs() { note("getter inputs"); return { first: ok, second: ok }; } }),
  "handler is a getter": () => ({ inputs: { first: ok, get second() { note("getter second"); return ok; } } }),
  inherited: () => ({ inputs: Object.assign(Object.create({ second: ok }), { first: ok }) }),
  "class instance fields": () => ({ inputs: new (class { first = ok; second = ok; })() }),
  "class instance methods": () => ({ inputs: new (class { first() { return Effect.void; } second() { return Effect.void; } })() }),
  frozen: () => Object.freeze({ inputs: Object.freeze({ first: ok, second: ok }) }),
  "symbol extra in inputs": () => ({ inputs: { first: ok, second: ok, [sym]: ok } }),
  "hidden (non enumerable) extra": () => ({ inputs: Object.defineProperty({ first: ok, second: ok }, "extra", { value: ok }) }),
  "hidden getter extra": () => ({ inputs: Object.defineProperty({ first: ok, second: ok }, "extra", { get: () => note("getter extra") }) }),
  "__proto__ extra": () => ({ inputs: JSON.parse('{"__proto__":1}', (k, v) => (k === "" ? Object.assign(v, { first: ok, second: ok }) : v)) }),
  "undefined extra": () => ({ inputs: { first: ok, second: ok, extra: undefined } }),
  "proxy inputs": () => ({ inputs: trapped({ first: ok, second: ok }, "inputs") }),
  "proxy table": () => trapped({ inputs: { first: ok, second: ok } }, "table"),
  "proxy function": () => two(trapped(ok, "fn")),
  "TOP extra handler `typo`": () => two(ok, { typo: ok }),
  "TOP `timeouts` misspelled": () => two(ok, { timeouts: ok }),
  "TOP outputs, none declared": () => two(ok, { outputs: ok }),
  "TOP init not a function": () => two(ok, { init: 42 }),
  "TOP init is null": () => two(ok, { init: null }),
  "TOP timeout not a function": () => two(ok, { timeout: 42 }),
  "TOP init is a getter": () => ({ inputs: { first: ok, second: ok }, get init() { note("getter init"); return ok; } }),
  "arity 0": () => two(() => Effect.void),
  "arity 5": () => two((_a: any, _b: any, _c: any, _d: any, _e: any) => Effect.void),
  "default arguments": () => two((_a: any, _b = {}, _c = "default") => Effect.void),
  "a class": () => two(Klass),
  async: () => two(async () => { note("async"); }),
  generator: () => two(function* () { note("generator"); yield* Effect.void; }),
  "returns nothing": () => two(() => undefined),
  "returns a number": () => two(() => 7),
  "an Effect, not a function": () => two(Effect.void),
};

it.effect("1 and 2: odd tables", () =>
  Effect.gen(function* () {
    for (const [name, table] of Object.entries(tables)) {
      const line: Array<string> = [];
      for (const [form, implement] of Object.entries(forms)) {
        ran = [];
        const made = implement(table());
        const atImplement = ran.length;
        ran = [];
        Program.inspect(pair);
        const bound = bind(made, pair);
        // No author code on inspect or bind, whatever the table.
        expect(ran, `${name} ${form}`).toEqual([]);
        let end = said(bound);
        if (end === "ACCEPTED") {
          const out = yield* run(made, [[() => ({ _tag: "second", data: { n: 1 } })]], pair);
          end += ` -> ${out.exits[0]}`;
        }
        line.push(`${form}: ${end}${atImplement ? ` (traps at implement ${atImplement})` : ""}${ran.length ? ` ran ${ran}` : ""}`);
      }
      console.log(`T ${name} | ${line.join(" | ")}`);
    }
  }),
);

it("2: the entry and the setup themselves", () => {
  for (const [form, implement] of Object.entries(forms)) {
    ran = [];
    const implementation = implement(two(ok));
    bind(implementation, pair);
    Program.bind(trapped({ declaration: pair, implementation }, "entry") as never);
    console.log(`T entry is a proxy, ${form} | on bind: ${ran}`);
    expect(said(bind(implement(two(ok), twin), pair))).toBe("refused implementation implementation");
  }
});

it.effect("1: a setup that is not an Effect, in `given` and `yield`", () =>
  Effect.gen(function* () {
    const setups: Record<string, any> = {
      undefined: undefined, "a function that returns an Effect": () => Effect.succeed({ a: 1 }),
      "a generator function": function* () { return { a: 1 }; }, "a plain object": { a: 1 }, "a promise": Promise.resolve({ a: 1 }),
    };
    for (const [name, setup] of Object.entries(setups)) {
      const mine = privately(setup);
      const table = {
        given: implementGiven(pair, setup, two((_: any, __: any, use: any) => Effect.sync(() => use.a.toFixed())) as never),
        yield: Program.implement(pair, two(() => Effect.map(mine, (use: any) => use.a.toFixed())) as never),
      };
      for (const [form, made] of Object.entries(table)) {
        const bound = said(bind(made, pair));
        const out = yield* run(made, [[() => ({ _tag: "second", data: { n: 1 } })]], pair);
        console.log(`S setup is ${name} | ${form} | ${bound} | records ${out.saved.length} | ${out.exits[0]}`);
      }
    }
  }),
);

it.effect("7: what arrives as the last argument", () =>
  Effect.gen(function* () {
    const seen: Array<unknown> = [];
    const made = implementGiven(pair, Effect.succeed("USE"), {
      inputs: {
        first: (...args: Array<unknown>) => Effect.sync(() => void seen.push(["first", args])),
        second: (_data: unknown, use: any) => Effect.sync(() => void seen.push(["second reads use too early", use])),
      },
      init: (...args: Array<unknown>) => Effect.sync(() => void seen.push(["init", args])),
    } as never);
    yield* run(made, [[() => ({ _tag: "first", data: { n: 1 } }), () => ({ _tag: "second", data: { n: 1 } })]], pair);
    console.log("A args |", JSON.stringify(seen));
  }),
);
