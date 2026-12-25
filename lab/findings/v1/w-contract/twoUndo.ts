/**
 * Two Undo histories on one page. The contract of each is the same `UndoContract`, with a prefix. The inputs take
 * upstream's `RpcGroup.prefix`. Outputs and handlers are plain records, so they take `prefixed`, the one owned helper.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import * as Undo from "../../edits/lib/Scoped.ts";
import { Program, State } from "../candidate2/kalfa.ts";
import * as UndoContract from "../candidate2/UndoContract.ts";
import { mergeOnce } from "./guard.ts";

/** Every key of a record gets the prefix, in the type too. */
export const prefixed = <const P extends string, T extends object>(prefix: P, record: T) =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [`${prefix}${key}`, value])) as {
    readonly [K in keyof T & string as `${P}${K}`]: T[K];
  };

const Words = Schema.Array(Schema.String);
const inputs = RpcGroup.make(
  Rpc.make("put", { payload: { side: Schema.Literals(["left", "right"]), text: Schema.String } }),
);
export const Desk = Program.make("desk", {
  // `mergeOnce` is the guard of names. Its type is loose, so the typed merge is said beside it.
  inputs:
    mergeOnce(inputs, UndoContract.inputs.prefix("left."), UndoContract.inputs.prefix("right.")) &&
    inputs.merge(UndoContract.inputs.prefix("left."), UndoContract.inputs.prefix("right.")),
  outputs: {
    left: Words,
    right: Words,
    ...prefixed("left.", UndoContract.outputs),
    ...prefixed("right.", UndoContract.outputs),
  },
});
export const DeskLive = Desk.toLayer(
  Effect.gen(function* () {
    const left = yield* State.make("left", { schema: Words, defaultValue: () => [] });
    const right = yield* State.make("right", { schema: Words, defaultValue: () => [] });
    const leftEdits = (yield* Undo.make("left-edits")).over([left], { restores: [] });
    const rightEdits = (yield* Undo.make("right-edits")).over([right], { restores: [] });
    return {
      outputs: {
        left: State.get(left),
        right: State.get(right),
        ...prefixed("left.", leftEdits.outputs),
        ...prefixed("right.", rightEdits.outputs),
      },
      reads: {},
      inputs: {
        put: ({ side, text }) =>
          State.update(side === "left" ? left : right, (all) => [...all, text]),
        ...prefixed("left.", leftEdits.inputs),
        ...prefixed("right.", rightEdits.inputs),
      },
    };
  }),
);
