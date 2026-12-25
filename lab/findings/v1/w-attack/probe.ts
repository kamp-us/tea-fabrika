/** The probe pages for the attack on candidate 2. Nothing here is a design: each part is the smallest thing that shows one case. */
import { Context, Effect, Schema } from "effect";
import { Rpc, RpcGroup, RpcMiddleware } from "effect/rpc";

import * as Candidate from "../candidate2/Fold.ts";
import { Program, State } from "../candidate2/kalfa.ts";
import * as UndoContract from "../candidate2/UndoContract.ts";
import * as Fixed from "./FoldFixed.ts";

// ---- Probe: what a fold is told ----
const Told = Schema.Struct({
  name: Schema.String,
  away: Schema.Boolean,
  changed: Schema.Array(Schema.String),
  before: Schema.String,
  after: Schema.String,
});
const text = (value: unknown) => JSON.stringify(value) ?? "undefined";
export const fault = { die: false };

export const Probe = Program.make("probe", {
  inputs: RpcGroup.make(
    Rpc.make("put", { payload: { key: Schema.String, value: Schema.Int }, success: Schema.Int }),
    Rpc.make("drop", { payload: { key: Schema.String }, success: Schema.Int }),
    Rpc.make("tick", { payload: { n: Schema.Int }, success: Schema.Int }),
    Rpc.make("add", { payload: { n: Schema.Int }, success: Schema.Int }),
    Rpc.make("noop", { success: Schema.Int }),
    Rpc.make("peek", { success: Schema.Int }),
  ),
  outputs: {
    told: Schema.Array(Told),
    told2: Schema.Array(Told),
    sum: Schema.Int,
    sumFresh: Schema.Boolean,
    sumBehind: Schema.Boolean,
    list: Schema.Array(Schema.Int),
  },
});
const probeWith = (Fold: typeof Candidate) =>
  Probe.toLayer(
    Effect.gen(function* () {
      const obj = yield* State.make("obj", {
        schema: Schema.Record(Schema.String, Schema.Int),
        defaultValue: () => ({}),
      });
      const when = yield* State.make("when", {
        schema: Schema.NumberFromString,
        defaultValue: () => 0,
      });
      const list = yield* State.make("list", {
        schema: Schema.Array(Schema.Int),
        defaultValue: () => [],
      });
      const teller = (name: string) =>
        Fold.make(name, {
          schema: Schema.Array(Told),
          init: () => [],
          over: [obj, when, list],
          fold: (all, step) => [
            ...all,
            {
              name: step.name,
              away: step.away,
              changed: [...step.changed],
              before: text(step.before),
              after: text(step.after),
            },
          ],
        });
      const told = yield* teller("told");
      const told2 = yield* teller("told2");
      /** The sum of the list, kept by a fold from what each step added. It throws when the test says so. */
      const sum = yield* Fold.make("sum", {
        schema: Schema.Int,
        init: () => 0,
        over: [list],
        fold: (total, step) => {
          if (fault.die) throw new Error("sum: a bug");
          const [was, now] = [step.before.list, step.after.list] as [Array<number>, Array<number>];
          return total + now.slice(was.length).reduce((a, b) => a + b, 0);
        },
      });
      return {
        outputs: {
          told: told.value,
          told2: told2.value,
          sum: sum.value,
          sumFresh: sum.fresh,
          sumBehind: sum.behind,
          list: State.get(list),
        },
        reads: {},
        inputs: {
          put: ({ key, value }: { readonly key: string; readonly value: number }) =>
            Effect.as(
              State.update(obj, (all) => ({ ...all, [key]: value })),
              value,
            ),
          drop: ({ key }: { readonly key: string }) =>
            Effect.as(
              State.update(obj, ({ [key]: _, ...rest }) => rest),
              0,
            ),
          tick: ({ n }: { readonly n: number }) => Effect.as(State.set(when, n), n),
          add: ({ n }: { readonly n: number }) =>
            Effect.as(
              State.update(list, (all) => [...all, n]),
              n,
            ),
          noop: () => Effect.succeed(0),
          /** It reads the list and writes nothing. */
          peek: () => Effect.map(State.get(list), (all) => all.length),
        },
      };
    }) as never,
  );
export const probeLayer = probeWith(Candidate);
export const probeFixed = probeWith(Fixed as never);

// ---- Gate: what a middleware may do ----
export class Denied extends Schema.TaggedError<Denied>()("Denied", { input: Schema.String }) {}
export class Odd extends Schema.TaggedError<Odd>()("Odd", { n: Schema.Int }) {}
export class Check extends RpcMiddleware.Service<Check>()("Check", { error: Denied }) {}
export const mode: { how: "pass" | "writeThenRefuse" | "twice" | "swallow" | "swallowBad" } = {
  how: "pass",
};
export const Gate = Program.make("gate", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { n: Schema.Int }, success: Schema.Int, error: Odd }),
  ).middleware(Check),
  outputs: { list: Schema.Array(Schema.Int), tries: Schema.Int },
});
export const gateLayer = Gate.toLayer(
  Effect.gen(function* () {
    const list = yield* State.make("list", {
      schema: Schema.Array(Schema.Int),
      defaultValue: () => [],
    });
    const tries = yield* State.make("tries", {
      schema: Schema.Int,
      defaultValue: () => 0,
      reversible: false,
    });
    const check = Check.of(
      (effect, { rpc }) =>
        Effect.gen(function* () {
          if (mode.how === "writeThenRefuse") {
            yield* State.update(tries, (n) => n + 1);
            return yield* new Denied({ input: rpc._tag });
          }
          if (mode.how === "twice") return yield* Effect.andThen(effect, effect);
          if (mode.how === "swallow") return yield* Effect.catch(effect, () => Effect.succeed(-1));
          if (mode.how === "swallowBad")
            return yield* Effect.catch(effect, () => Effect.succeed("not a number"));
          return yield* effect;
        }) as never,
    );
    return {
      middleware: Context.make(Check, check),
      outputs: { list: State.get(list), tries: State.get(tries) },
      reads: {},
      inputs: {
        save: Effect.fnUntraced(function* ({ n }: { readonly n: number }) {
          if (n % 2 === 1) return yield* new Odd({ n });
          yield* State.update(list, (all) => [...all, n]);
          return n;
        }),
      },
    };
  }) as never,
);

// ---- Merge: two libraries that both give `undo` ----
export const otherUndo = RpcGroup.make(
  Rpc.make("undo", { payload: { steps: Schema.Int }, success: Schema.Boolean }),
);
export const both = otherUndo.merge(UndoContract.inputs);
export const bothTurned = UndoContract.inputs.merge(otherUndo);

// ---- Gate, next version: the same name and input, and the answer is now text ----
export const GateNext = Program.make("gate", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { n: Schema.Int }, success: Schema.String, error: Odd }),
  ),
  outputs: { list: Schema.Array(Schema.Int), tries: Schema.Int },
});
export const gateNextLayer = GateNext.toLayer(
  Effect.gen(function* () {
    const list = yield* State.make("list", {
      schema: Schema.Array(Schema.Int),
      defaultValue: () => [],
    });
    const tries = yield* State.make("tries", {
      schema: Schema.Int,
      defaultValue: () => 0,
      reversible: false,
    });
    return {
      outputs: { list: State.get(list), tries: State.get(tries) },
      reads: {},
      inputs: {
        save: ({ n }: { readonly n: number }) =>
          Effect.as(
            State.update(list, (all) => [...all, n]),
            `saved ${n}`,
          ),
      },
    };
  }) as never,
);
