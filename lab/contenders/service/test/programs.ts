/** Small programs the tests need: one that writes two states and can fail, and one that parks at named points. */
import { Context, Effect, Schema } from "effect";

import { Process, Program, State } from "../kernel/index.ts";
import * as Sequence from "../lib/Sequence.ts";

export const a = State.make("pair/a", { schema: Schema.Int, defaultValue: () => 0 });
export const b = State.make("pair/b", { schema: Schema.Int, defaultValue: () => 0 });
export const ticks = State.make("pair/ticks", { schema: Schema.Int, defaultValue: () => 0 });
export const first = Sequence.make("pair/first");
export const second = Sequence.make("pair/second");

export class Nope extends Schema.TaggedError<Nope>()("Nope", { why: Schema.String }) {}

/** The host of the test program: the step waits here, so a test can stop it at a chosen point. */
export class Gate extends Context.Service<Gate, { readonly at: (point: string) => Effect.Effect<void> }>()(
  "lab/service/test/Gate",
) {}
export const gateOpen = Gate.of({ at: () => Effect.void });

export const Pair = Program.make("pair", {
  inputs: {
    both: Schema.Struct({ end: Schema.Literals(["well", "fail", "die"]) }),
    quick: Schema.Struct({}),
    ids: Schema.Struct({}),
  },
  events: { wrote: Schema.Struct({ a: Schema.Int, b: Schema.Int }), ids: Schema.Array(Schema.Int) },
  error: Nope,
});

export const PairLive = Program.implement(Pair, {
  inputs: {
    both: Effect.fnUntraced(function* ({ end }) {
      const gate = yield* Gate;
      yield* gate.at("before");
      yield* a.update((n) => n + 1);
      yield* gate.at("between");
      yield* b.update((n) => n + 1);
      yield* Pair.say("wrote", { a: yield* a, b: yield* b });
      yield* gate.at("after");
      if (end === "fail") return yield* new Nope({ why: "asked to" });
      if (end === "die") return yield* Effect.die(new Error("boom"));
    }),
    quick: () => a.update((n) => n + 100),
    ids: Effect.fnUntraced(function* () {
      yield* Pair.say("ids", [yield* first.next, yield* first.next, yield* second.next]);
    }),
  },
  // A library's own fiber: it writes a state 50 times, each as a step of its own, while inputs run.
  background: Effect.gen(function* () {
    const self = yield* Process.Self;
    for (let n = 0; n < 50; n++) {
      yield* self.run(ticks.update((n) => n + 1));
      yield* Effect.yieldNow;
    }
  }),
});
