/**
 * The same tiny program on both APIs. One input `put` and one question `peek`, each declared to answer `{ a }`.
 * The code behind each answers more than it declares (`secret`), or the wrong type when asked to.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../../candidate2/kalfa.ts";
import * as Machine from "../../rival/Machine.ts";

const A = Schema.Struct({ a: Schema.Number });
const Wrong = { wrong: Schema.Boolean };

export const C2 = Program.make("reads", {
  inputs: RpcGroup.make(Rpc.make("put", { payload: Wrong, success: A })),
  reads: RpcGroup.make(Rpc.make("peek", { payload: Wrong, success: A })),
  events: {},
});
export const C2Live = C2.toLayer(
  Effect.gen(function* () {
    const kept = yield* State.make("kept", { schema: Schema.Number, defaultValue: () => 0 });
    const answer = (wrong: boolean, a: number) =>
      wrong ? ({ a: "one", secret: "s" } as never) : { a, secret: "s" };
    return {
      outputs: {},
      inputs: {
        put: Effect.fnUntraced(function* ({ wrong }) {
          yield* State.update(kept, (n) => n + 1);
          return answer(wrong, yield* State.get(kept));
        }),
      },
      reads: { peek: ({ wrong }) => Effect.map(State.get(kept), (n) => answer(wrong, n)) },
    };
  }),
);

const R = Machine.model({ kept: Schema.Number });
const answer = (wrong: boolean, a: number) =>
  wrong ? ({ a: "one", secret: "s" } as never) : { a, secret: "s" };
export const rival = Machine.make("reads", {
  model: R.fields,
  init: () => ({ kept: 0 }),
  events: {},
  inputs: {
    put: R.input({
      payload: Wrong,
      success: A,
      error: Schema.Never,
      run: ({ kept }, { wrong }) => ({
        model: { kept: kept + 1 },
        answer: answer(wrong, kept + 1),
      }),
    }),
  },
  outputs: {
    peek: R.output(A, ({ kept }, { wrong }: { readonly wrong: boolean }) => answer(wrong, kept)),
  },
});
