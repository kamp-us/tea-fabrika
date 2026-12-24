/** The other side of three splits, on the same kernel. */
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { Process, Program } from "../program/index.ts";
import { NotesImpl } from "../programs/Notes.ts";
import { NotesAsList } from "../readings/NotesAsList.ts";
import * as Saying from "../readings/Saying.ts";
import { State, Store } from "../state/index.ts";
import { life } from "./kit.ts";

it.effect("one list or one state for each note: 30 drawn runs say the same", () =>
  Effect.gen(function* () {
    for (let seed = 1; seed <= 30; seed++) {
      let r = seed * 7;
      const next = (n: number) => (r = (r * 48271) % 2147483647) % n;
      const inputs = Array.from({ length: 30 }, () => {
        const roll = next(10);
        if (roll < 4) return ["save", { text: `note ${next(5)}` }] as const;
        if (roll < 6) return ["archive", { id: next(8) }] as const;
        return [(["find", "undo", "undo", "redo"] as const)[next(4)]!, { text: "" }] as const;
      });
      const run = (impl: typeof NotesImpl | typeof NotesAsList) =>
        life(new Store.Disk(), Effect.gen(function* () {
          const process = yield* Process.make(impl as typeof NotesImpl, { id: "notes" });
          return yield* Effect.forEach(inputs, ([input, payload]) => process.send(input as "find", payload as { text: string }));
        }));
      expect([seed, yield* run(NotesImpl)]).toEqual([seed, yield* run(NotesAsList)]);
    }
  }));

it.effect("a handler that says its events, and says part of them before it fails", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    class Took extends Schema.TaggedClass<Took>()("took", { n: Schema.Int }) {}
    const Stock = Program.make("stock", { inputs: { take: { n: Schema.Int } }, events: [Took], error: Schema.Literal("empty") });
    const left = State.make("left", { schema: Schema.Int, defaultValue: () => 3 });
    const impl = Program.implement(Stock, {
      uses: [left],
      handlers: {
        take: Saying.handler(({ n }: { readonly n: number }, say: Saying.Say<Took>) =>
          Effect.gen(function* () {
            for (let i = 1; i <= n; i++) {
              if ((yield* State.get(left)) === 0) return yield* Effect.fail("empty" as const);
              yield* State.update(left, (all) => all - 1);
              yield* say(new Took({ n: i }));
            }
          }),
        ),
      },
    });
    const stock = yield* Process.make(impl, { id: "stock" });
    expect(yield* stock.send("take", { n: 2 })).toMatchObject([{ n: 1 }, { n: 2 }]);
    expect(yield* Effect.flip(stock.send("take", { n: 2 }))).toBe("empty");
    expect(yield* stock.query(State.get(left))).toBe(1);
  })));
