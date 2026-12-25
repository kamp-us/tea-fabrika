/**
 * One small program with the same faults in its questions and in its inputs, made on any of three wirings:
 * `plain` is candidate 2 as it is, `failing` lets a question fail (`read-fail`), `checked` also reads its answer
 * through its schema (`study/reads`).
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Process } from "../../../../candidates/joined/kalfa/index.ts";
import { Program as Plain, State } from "../../candidate2/kalfa.ts";
import { Program as Checked } from "../../study/reads/kalfa.ts";
import { Program as Failing } from "../read-fail/kalfa.ts";

const A = Schema.Struct({ a: Schema.Number });
export const Row = Schema.Struct({ id: Schema.Number, text: Schema.String });
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Number }) {}
/** Each way to end, by name. The questions and the inputs share this list, so the faults are the same. */
export const Way = Schema.Literals([
  "right",
  "fails",
  "more",
  "wrong",
  "bug",
  "failsMore",
  "undeclared",
  "lookalike",
]);
type Way = typeof Way.Type;

const ways: Record<Way, () => Effect.Effect<any, any>> = {
  right: () => Effect.succeed({ a: 1 }),
  fails: () => Effect.fail(new Missing({ id: 7 })),
  more: () => Effect.succeed({ a: 1, extra: "HIDDEN" }),
  wrong: () => Effect.succeed({ a: "HIDDEN" }),
  bug: () => Effect.die(new Error("a bug that says HIDDEN")),
  failsMore: () => Effect.fail(Object.assign(new Missing({ id: 7 }), { extra: "HIDDEN" })),
  undeclared: () => Effect.fail("HIDDEN"),
  // No error of this question. It is one of the process's own, which the door declares for every call.
  lookalike: () => Effect.fail(new Process.StepRefused({ reason: "HIDDEN" } as never)),
};
/** The cast stands for code that was not compiled against its contract. */
const end = ({ way }: { readonly way: Way }) =>
  ways[way]() as Effect.Effect<{ a: number }, Missing>;

const make = (Program: typeof Checked) => {
  const P = Program.make("faults", {
    inputs: RpcGroup.make(
      Rpc.make("put", { payload: { way: Way }, success: A, error: Missing }),
      Rpc.make("fill", { payload: { n: Schema.Int }, success: Schema.Int }),
    ),
    reads: RpcGroup.make(
      Rpc.make("ask", { payload: { way: Way }, success: A, error: Missing }),
      Rpc.make("count", { success: Schema.Int }),
      Rpc.make("day", { success: Schema.DateFromString }),
      Rpc.make("whole", { success: Schema.Int }),
      Rpc.make("nothing"),
      Rpc.make("byName", { success: Schema.Record(Schema.String, Schema.Number) }),
      Rpc.make("rows", { success: Schema.Array(Row) }),
    ),
    events: {},
  });
  const live = P.toLayer(
    Effect.gen(function* () {
      const steps = yield* State.make("steps", { schema: Schema.Int, defaultValue: () => 0 });
      const rows = yield* State.make("rows", { schema: Schema.Array(Row), defaultValue: () => [] });
      return {
        outputs: {},
        inputs: {
          put: Effect.fnUntraced(function* (payload) {
            yield* State.update(steps, (n) => n + 1);
            return yield* end(payload);
          }),
          fill: Effect.fnUntraced(function* ({ n }) {
            yield* State.set(
              rows,
              Array.from({ length: n }, (_, id) => ({ id, text: `row ${id}` })),
            );
            return n;
          }),
        },
        reads: {
          ask: end,
          count: () => State.get(steps),
          day: () => Effect.succeed(new Date(0)),
          whole: () => Effect.succeed(1.5),
          // The value is wrong, and its key is data.
          byName: () => Effect.succeed({ HIDDEN: "wrong" }) as never,
          nothing: () => Effect.succeed("HIDDEN") as never,
          rows: () => State.get(rows),
        },
      };
    }),
  );
  return { P, live };
};

export const wirings = {
  // The plain wiring's types refuse a question that fails. At run time it is the same wiring.
  plain: make(Plain as never),
  failing: make(Failing as never),
  checked: make(Checked),
};
export type Wiring = keyof typeof wirings;
