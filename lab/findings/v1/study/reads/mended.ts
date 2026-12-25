/** The tiny program of `programs.ts` on the mended wiring, with a question that fails and one that answers a lot. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { State } from "../../candidate2/kalfa.ts";
import { Program as Plain } from "../../x/read-fail/kalfa.ts";
import { Program as Mended } from "./kalfa.ts";

const A = Schema.Struct({ a: Schema.Number });
const Row = Schema.Struct({ id: Schema.Number, text: Schema.String });
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Number }) {}

const make = (Program: typeof Mended) => {
  const P = Program.make("reads", {
    inputs: RpcGroup.make(Rpc.make("put", { payload: { n: Schema.Number }, success: A })),
    reads: RpcGroup.make(
      Rpc.make("peek", { payload: { wrong: Schema.Boolean }, success: A }),
      Rpc.make("find", { payload: { id: Schema.Number }, success: A, error: Missing }),
      Rpc.make("undeclared", { success: A }),
      Rpc.make("all", { success: Schema.Array(Row) }),
    ),
    events: {},
  });
  const Live = P.toLayer(
    Effect.gen(function* () {
      const rows = yield* State.make("rows", { schema: Schema.Array(Row), defaultValue: () => [] });
      return {
        outputs: {},
        inputs: {
          put: Effect.fnUntraced(function* ({ n }) {
            yield* State.set(
              rows,
              Array.from({ length: n }, (_, id) => ({ id, text: `row ${id}` })),
            );
            return { a: n };
          }),
        },
        reads: {
          peek: ({ wrong }) =>
            Effect.succeed(wrong ? ({ a: "one", secret: "s" } as never) : { a: 1, secret: "s" }),
          find: ({ id }) =>
            id === 1 ? Effect.succeed({ a: 1 }) : Effect.fail(new Missing({ id })),
          undeclared: () => Effect.fail("not declared") as never,
          all: () => State.get(rows),
        },
      };
    }),
  );
  return { P, Live };
};
export const mended = make(Mended);
export const plain = make(Plain as never);
