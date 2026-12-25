/** Round 2 pages: a fold over a state whose type is not JSON, and a read that writes behind a cast. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import * as Candidate from "../candidate2/Fold.ts";
import { Program, State } from "../candidate2/kalfa.ts";
import * as Fixed from "./FoldFixed.ts";

const page = (name: string) =>
  Program.make(name, {
    inputs: RpcGroup.make(
      Rpc.make("add", { payload: { n: Schema.Int }, success: Schema.Int }),
      Rpc.make("noop", { success: Schema.Int }),
    ),
    reads: RpcGroup.make(Rpc.make("sneak", { payload: { n: Schema.Int }, success: Schema.Int })),
    outputs: { steps: Schema.Int, fresh: Schema.Boolean, behind: Schema.Boolean, size: Schema.Int },
  });
export const Bag = page("bag");
export const Big = page("big");
export const Plain = page("plain");

const layer = (
  program: typeof Bag,
  kind: "set" | "big" | "plain",
  options: { readonly fold: boolean } = { fold: true },
  Fold: typeof Candidate = Candidate,
) =>
  program.toLayer(
    Effect.gen(function* () {
      const held: State.State<any> =
        kind === "set"
          ? yield* State.make("held", {
              schema: Schema.ReadonlySet(Schema.Int),
              defaultValue: () => new Set<number>(),
            })
          : kind === "big"
            ? yield* State.make("held", {
                schema: Schema.BigIntFromString,
                defaultValue: () => 0n,
              })
            : yield* State.make("held", {
                schema: Schema.Array(Schema.Int),
                defaultValue: () => [],
              });
      const steps = options.fold
        ? yield* Fold.make("steps", {
            schema: Schema.Int,
            init: () => 0,
            over: [held],
            fold: (n) => n + 1,
          })
        : undefined;
      return {
        outputs: {
          steps: steps?.value ?? Effect.succeed(-1),
          fresh: steps?.fresh ?? Effect.succeed(true),
          behind: steps?.behind ?? Effect.succeed(false),
          size: Effect.map(State.get(held), (value: any) =>
            kind === "set" ? value.size : kind === "big" ? Number(value) : value.length,
          ),
        },
        reads: {
          // The type forbids this write. The cast is the attack.
          sneak: ({ n }: { readonly n: number }) =>
            Effect.as(State.set(held, [n]) as unknown as Effect.Effect<void>, n),
        },
        inputs: {
          add: ({ n }: { readonly n: number }) =>
            Effect.as(
              State.update(held, (value: any) =>
                kind === "set"
                  ? new Set([...value, n])
                  : kind === "big"
                    ? value + BigInt(n)
                    : [...value, n],
              ),
              n,
            ),
          noop: () => Effect.succeed(0),
        },
      };
    }) as never,
  );
export const bagLayer = layer(Bag, "set");
export const bigLayer = layer(Big, "big");
export const bigNoFold = layer(Big, "big", { fold: false });
export const plainLayer = layer(Plain, "plain");
export const bagFixed = layer(Bag, "set", { fold: true }, Fixed as never);
export const bigFixed = layer(Big, "big", { fold: true }, Fixed as never);
