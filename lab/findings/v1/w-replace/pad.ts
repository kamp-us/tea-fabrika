/**
 * Pad: the smallest program with a contract that can be moved one part at a time. One state, an input `add`, an input
 * `undo` that stands for a library's input, and a read `count`. Each option moves one part of the contract or the code.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../candidate2/kalfa.ts";

export class Full extends Schema.TaggedError<Full>()("Full", { limit: Schema.Int }) {}
export const Item = Schema.Struct({ id: Schema.Int });
export const Words = Schema.Literals(["undone", "changed", "blocked"]);

export interface Moves {
  readonly name?: string;
  readonly renamedFrom?: ReadonlyArray<string>;
  readonly payload?: Schema.Struct.Fields;
  readonly success?: Schema.Top;
  readonly answer?: (id: number) => unknown;
  /** `add` fails with `Full` past this many. It puts `Full` in the contract. */
  readonly limit?: number;
  /** `Full` is in the contract though nothing fails with it. */
  readonly declaresFull?: boolean;
  readonly words?: Schema.Top;
  readonly word?: string;
  readonly undo?: false;
  readonly count?: "read" | "input" | "none";
  /** A read that the first contract did not have. */
  readonly last?: true;
}
export const pad = (moves: Moves = {}) => {
  const failing = moves.limit !== undefined || moves.declaresFull === true;
  const count = Rpc.make("count", { success: Schema.Int });
  const inputs: Array<Rpc.Any> = [
    Rpc.make("add", {
      payload: moves.payload ?? { text: Schema.String },
      success: (moves.success ?? Item) as typeof Item,
      ...(failing ? { error: Full } : {}),
    }),
  ];
  if (moves.undo !== false)
    inputs.push(Rpc.make("undo", { success: (moves.words ?? Words) as typeof Words }));
  if (moves.count === "input") inputs.push(count);
  const reads: Array<Rpc.Any> = [];
  if ((moves.count ?? "read") === "read") reads.push(count);
  if (moves.last === true) reads.push(Rpc.make("last", { success: Schema.String }));
  const program = (Program.make as any)(moves.name ?? "pad", {
    inputs: RpcGroup.make(...(inputs as [])),
    reads: RpcGroup.make(...(reads as [])),
    ...(moves.renamedFrom === undefined ? {} : { renamedFrom: moves.renamedFrom }),
  }) as ReturnType<typeof Program.make>;
  const layer = (program.toLayer as any)(
    Effect.gen(function* () {
      const items = yield* State.make("items", {
        schema: Schema.Array(Schema.String),
        defaultValue: () => [],
      });
      const size = Effect.map(State.get(items), (all) => all.length);
      return {
        outputs: {},
        reads: {
          ...((moves.count ?? "read") === "read" ? { count: () => size } : {}),
          ...(moves.last === true
            ? { last: () => Effect.map(State.get(items), (all) => all.at(-1) ?? "") }
            : {}),
        },
        inputs: {
          add: Effect.fnUntraced(function* ({ text }: { readonly text: string }) {
            const id = (yield* size) + 1;
            if (moves.limit !== undefined && id > moves.limit)
              return yield* new Full({ limit: moves.limit });
            yield* State.update(items, (all) => [...all, text]);
            return moves.answer?.(id) ?? { id };
          }),
          ...(moves.undo === false ? {} : { undo: () => Effect.succeed(moves.word ?? "blocked") }),
          ...(moves.count === "input" ? { count: () => size } : {}),
        },
      };
    }),
  ) as ReturnType<typeof program.toLayer>;
  return [program, layer] as const;
};
