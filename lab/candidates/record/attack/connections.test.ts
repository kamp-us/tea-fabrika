/** Attacks on connections: nothing lost, nothing doubled. */
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { Connection, Process, Program } from "../program/index.ts";
import { State, Store } from "../state/index.ts";
import { life, quiet } from "../test/kit.ts";

const n = { n: Schema.Int };
const heard = State.make("heard", { schema: Schema.Array(Schema.String), defaultValue: () => [] as Array<string> });
const receiver = (...inputs: ReadonlyArray<string>) =>
  Program.implement(Program.make("r", { inputs: Object.fromEntries(inputs.map((input) => [input, n])) }), {
    uses: [heard],
    handlers: Object.fromEntries(inputs.map((input) => [input, ({ n }: any) => Effect.as(State.update(heard, (all) => [...all, `${n}`]), [])])),
  } as any) as Program.Implementation<any, any, never>;
const sender = (tag: string, renamedEvents: object = {}, more: ReadonlyArray<string> = []) => {
  const make = (name: string) => Schema.TaggedStruct(name, n);
  return Program.implement(Program.make("s", { inputs: { say: n, other: n }, events: [tag, ...more].map(make), renamedEvents } as any), {
    uses: [], handlers: { say: ({ n }: any) => Effect.succeed({ _tag: tag, n }), other: ({ n }: any) => Effect.succeed({ _tag: more[0], n }) },
  } as any) as Program.Implementation<any, any, never>;
};
const make = Connection.make as (from: any, to: any, routes: any) => Effect.Effect<any, any, any>;

it.effect("an event renamed after it was handed over is not handed over again", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const day = (from: any, routes: any, k: number) =>
      life(disk, Effect.gen(function* () {
        const [s, r] = [yield* Process.make(from, { id: "s" }), yield* Process.make(receiver("take"), { id: "r" })] as any;
        yield* make(s, r, routes);
        yield* s.send("say", { n: k });
        yield* quiet;
        return yield* r.query(State.get(heard));
      }) as Effect.Effect<any, any, any>);
    expect(yield* day(sender("saved"), { saved: "take" }, 1)).toEqual(["1"]);
    expect(yield* day(sender("kept", { saved: "kept" }), { kept: "take" }, 2)).toEqual(["1", "2"]);
  }) as Effect.Effect<any, any>);

it.effect("two wires whose names join to the same text each keep a place of their own", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const lives = (routes: any) =>
      life(disk, Effect.gen(function* () {
        const [s, r] = [yield* Process.make(sender("a", {}, ["a>b"]), { id: "s" }), yield* Process.make(receiver("b>c", "c"), { id: "r" })] as any;
        if (s.journal.head() === 0) { yield* s.send("say", { n: 1 }); yield* s.send("other", { n: 2 }); }
        yield* make(s, r, routes);
        yield* quiet;
        return yield* r.query(State.get(heard));
      }) as Effect.Effect<any, any, any>);
    yield* lives({ "a>b": "c" });
    expect([...(yield* lives({ a: "b>c" }))].sort()).toEqual(["1", "2"]);
  }) as Effect.Effect<any, any>);
