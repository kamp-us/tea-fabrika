/**
 * An order of crates whose inputs answer nothing. Each answer is kept in a state under its message id, and a
 * question gives it. On the `join2` worker's kernel, which hands a step its message id. No kernel line is changed.
 */
import { Effect, Schema } from "effect";

import type { Kernel } from "../../w-doors/kit.ts";
import * as Mine from "../join2/kernel/index.ts";

export const Lab = Mine as unknown as Kernel;
export const test = { bug: false };

const First = Schema.Struct({ crates: Schema.Number });
/** The later version says the unit too. An old answer does not have it. */
const Strict = Schema.Struct({ crates: Schema.Number, unit: Schema.String });
const Mended = Schema.Struct({
  crates: Schema.Number,
  unit: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("crate"))),
});
const answers = { first: First, strict: Strict, mended: Mended } as const;

/** `map`: one state holds every answer. `family`: the kernel's state family, one saved state for each message id. */
export const order = (version: keyof typeof answers = "first", keep: "map" | "family" = "map") => {
  const { Program, State, Step } = Mine;
  const Answer = answers[version] as Schema.Codec<any, any>;
  const Order = Program.make("order", {
    inputs: { add: { crates: Schema.Number } },
    views: { total: Schema.Number, answerOf: Schema.NullOr(Answer) },
  } as never) as any;
  const OrderLive = Order.toLayer(
    Effect.gen(function* () {
      const total = yield* State.make("total", { schema: Schema.Number, defaultValue: () => 0 });
      // The whole design: the answers are a state, under the id of the message that made them.
      const map = yield* State.make("answers", {
        schema: Schema.Record(Schema.String, Answer),
        defaultValue: () => ({}),
      });
      const one = yield* State.family("answer", {
        schema: Schema.NullOr(Answer),
        defaultValue: () => null,
      });
      const keepIt = (id: string, answer: unknown) =>
        keep === "map"
          ? State.update(map, (all: Record<string, unknown>) => ({ ...all, [id]: answer }))
          : State.set(one(id), answer);
      const answerOf = (id: string) =>
        keep === "map"
          ? Effect.map(State.get(map), (all: Record<string, unknown>) => all[id] ?? null)
          : State.get(one(id));
      yield* Order.view("total", State.get(total));
      yield* Order.view("answerOf", answerOf as never);
      return Order.of({
        add: Effect.fnUntraced(function* ({ crates }: { readonly crates: number }) {
          const { id } = yield* Step.CurrentMessage;
          const now = (yield* State.get(total)) + crates;
          yield* State.set(total, now);
          const answer = version === "first" ? { crates: now } : { crates: now, unit: "crate" };
          yield* keepIt(id, answer);
          if (test.bug) return yield* Effect.die(new Error("a step with a bug"));
        }),
      });
    }) as never,
  );
  return { Order, OrderLive };
};
