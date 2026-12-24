/** Three copies of one process at once, over a store and handlers that give way at random points. From a seed. */
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";

import { random } from "../../conformance/model.ts";
import { Process, Program, State, Store } from "../../contenders/service/kernel/index.ts";
import * as Sequence from "../../contenders/service/lib/Sequence.ts";

const items = State.make("items", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const ticks = State.make("ticks", { schema: Schema.Int, defaultValue: () => 0 });
const ids = Sequence.make("ids");
const Bag = Program.make("bag", { inputs: { put: Schema.String }, events: { put: Schema.Struct({ id: Schema.Int, text: Schema.String }) } });

it.effect("CONFIRMED T4, one OS process: 150 seeds of three live copies lose nothing, double nothing and agree", () =>
  Effect.gen(function* () {
    const failures: Array<string> = [];
    let dropped = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const next = random(seed);
      const pause = Effect.suspend(() => Effect.forEach(Array.from({ length: Math.floor(next() * 6) }), () => Effect.yieldNow, { discard: true }));
      const disk = Store.makeDisk();
      const store = Store.make({
        append: (log, record) =>
          Effect.andThen(pause, Effect.sync(() => void disk.set(log, [...(disk.get(log) ?? []), record]))).pipe(Effect.tap(() => pause)),
        read: (log, from) => Effect.andThen(pause, Effect.sync(() => (disk.get(log) ?? []).slice(from))),
      });
      const live = Program.implement(Bag, {
        inputs: {
          put: Effect.fnUntraced(function* (text) {
            const id = yield* ids.next;
            yield* pause;
            yield* items.update((all) => [...all, `${id}:${text}`]);
            yield* pause;
            yield* Bag.say("put", { id, text });
          }),
        },
      });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const copies = [yield* Process.make(live, "b"), yield* Process.make(live, "b"), yield* Process.make(live, "b")];
          const answers = yield* Effect.forEach(
            Array.from({ length: 30 }, (_, n) => n),
            (n) => {
              const copy = copies[Math.floor(next() * 3)]!;
              return n % 5 === 0
                ? Effect.as(Effect.orDie(copy.run(Effect.andThen(pause, ticks.update((all) => all + 1)))), undefined)
                : Effect.map(copy.call("put", `t${n}`, { id: `m${n}` }), (said) => said[0]?.payload);
            },
            { concurrency: "unbounded" },
          );
          const told = answers.flatMap((each) => (each === undefined ? [] : [`${each.id}:${each.text}`]));
          for (const copy of copies) yield* copy.call("put", "last", { id: "last" });
          for (const copy of copies) {
            const kept = (yield* copy.read(items)).filter((each) => !each.endsWith(":last"));
            const beats = yield* copy.read(ticks);
            const said = (yield* copy.events).length;
            if (kept.length !== 24 || new Set(kept.map((each) => each.split(":")[0])).size !== 24 || beats !== 6 || said !== 25 || told.some((each) => !kept.includes(each)))
              failures.push(`seed ${seed}: ${kept.length} items, ${beats} ticks, ${said} events`);
          }
        }),
      ).pipe(Effect.provideService(Store.Store, store));
      const steps = disk.get("b")!.map((line) => JSON.parse(line)).filter((record) => record._tag === "step").length;
      dropped += steps - 31;
    }
    console.log(`150 seeds: ${dropped} steps ran and were dropped`);
    expect(failures).toEqual([]);
    expect(dropped).toBeGreaterThan(100);
  }),
);
