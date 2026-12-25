/** Inventory on candidate 3, by an author who did not build it. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup, RpcMiddleware } from "effect/rpc";

import { Command } from "../../../../candidates/joined/kalfa/index.ts";
import * as Sequence from "../../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../../edits/lib/Scoped.ts";
import * as UndoContract from "../../candidate2/UndoContract.ts";
import * as Fold from "../Fold3.ts";
import { Program, State } from "../kalfa.ts";

// ---- the contract ----
const Level = Schema.Struct({ onHand: Schema.Int, held: Schema.Int });
const Hold = Schema.Struct({
  id: Schema.Int,
  item: Schema.String,
  n: Schema.Int,
  status: Schema.Literals(["held", "released", "shipped", "expired"]),
});
export class Short extends Schema.TaggedError<Short>()("Short", {
  item: Schema.String,
  free: Schema.Int,
}) {}
export class NoHold extends Schema.TaggedError<NoHold>()("NoHold", { id: Schema.Int }) {}
export class NoItem extends Schema.TaggedError<NoItem>()("NoItem", { item: Schema.String }) {}
export class BelowZero extends Schema.TaggedError<BelowZero>()("BelowZero", {
  item: Schema.String,
}) {}
/** The rule: no count is ever below zero, and no more is held than is on hand. It may fail any input under it. */
export class NeverBelowZero extends RpcMiddleware.Service<NeverBelowZero>()("NeverBelowZero", {
  error: BelowZero,
}) {}
const amount = { item: Schema.String, n: Schema.Int };
export const Inventory = Program.make("inventory", {
  inputs: RpcGroup.make(
    Rpc.make("receive", { payload: amount, success: Level }),
    Rpc.make("reserve", { payload: amount, success: Hold, error: Short }),
    Rpc.make("release", { payload: { id: Schema.Int }, success: Hold, error: NoHold }),
    Rpc.make("ship", { payload: { id: Schema.Int }, success: Level, error: NoHold }),
  )
    .middleware(NeverBelowZero)
    .merge(UndoContract.inputs),
  reads: RpcGroup.make(
    Rpc.make("stock", {
      payload: { item: Schema.String },
      success: Schema.Struct({ onHand: Schema.Int, held: Schema.Int, free: Schema.Int }),
      // Candidate 3: a read may fail with its declared error.
      error: NoItem,
    }),
  ),
  events: { expired: Schema.Struct({ id: Schema.Int }) },
  outputs: { low: Schema.Array(Schema.String), holds: Schema.Array(Hold), ...UndoContract.outputs },
});

// ---- the code ----
/** A test holds the timer with `hold`, and makes `ship` take twice with `loses`. */
export const outside: { hold: Promise<void> | undefined; loses: boolean } = {
  hold: undefined,
  loses: false,
};
const Stock = Schema.Record(Schema.String, Level);
const none = { onHand: 0, held: 0 };
export const inventoryLayer = (lowUnder = 3) =>
  Inventory.toLayer(
    Effect.gen(function* () {
      // One record and not a family: a fold is over whole states, and a family has no list of its keys.
      const stock = yield* State.make("stock", { schema: Stock, defaultValue: () => ({}) });
      const holds = yield* State.make("holds", {
        schema: Schema.Array(Hold),
        defaultValue: () => [],
      });
      const ids = yield* Sequence.make("hold-ids");
      const edits = (yield* Undo.make("edits")).over([stock, holds], { restores: [] });
      const low = yield* Fold.make("low", {
        schema: Schema.Array(Schema.String),
        init: () => [],
        over: { stock },
        fold: (_, step) =>
          Object.entries(step.after.stock)
            .filter(([, level]) => level.onHand - level.held < lowUnder)
            .map(([item]) => item)
            .toSorted(),
      });
      const settle = (id: number, status: "released" | "shipped" | "expired", takes: boolean) =>
        Effect.gen(function* () {
          const hold = (yield* State.get(holds)).find(
            (each) => each.id === id && each.status === "held",
          );
          if (hold === undefined) return undefined;
          const took = takes ? hold.n * (outside.loses ? 2 : 1) : 0;
          yield* State.update(holds, (all) =>
            all.map((each) => (each.id === id ? { ...each, status } : each)),
          );
          yield* State.update(stock, (all) => {
            const level = all[hold.item] ?? none;
            return {
              ...all,
              [hold.item]: { onHand: level.onHand - took, held: level.held - hold.n },
            };
          });
          return { ...hold, status };
        });
      const timer = yield* Command.make("expire", {
        payload: { id: Schema.Int },
        success: Schema.Struct({}),
        run: () =>
          Effect.as(
            Effect.promise(() => outside.hold ?? new Promise<void>(() => {})),
            {},
          ),
        // A hold that was shipped or released by now is left alone.
        onSuccess: (_, { id }) =>
          Effect.flatMap(settle(id, "expired", false), (hold) =>
            hold === undefined ? Effect.void : Inventory.emit("expired", { id }),
          ),
      });
      const rule = Inventory.guard(NeverBelowZero, (next) =>
        Effect.gen(function* () {
          const answer = yield* next;
          for (const [item, level] of Object.entries(yield* State.get(stock)))
            if (level.onHand < 0 || level.held < 0 || level.held > level.onHand)
              return yield* new BelowZero({ item });
          return answer;
        }),
      );
      return {
        middleware: rule,
        outputs: { low: low.value, holds: State.get(holds), ...edits.outputs },
        reads: {
          stock: ({ item }) =>
            Effect.flatMap(State.get(stock), (all) => {
              const level = all[item];
              return level === undefined
                ? Effect.fail(new NoItem({ item }))
                : Effect.succeed({ ...level, free: level.onHand - level.held });
            }),
        },
        inputs: {
          receive: Effect.fnUntraced(function* ({ item, n }) {
            const level = (yield* State.get(stock))[item] ?? none;
            const next = { ...level, onHand: level.onHand + n };
            yield* State.update(stock, (all) => ({ ...all, [item]: next }));
            return next;
          }),
          reserve: Effect.fnUntraced(function* ({ item, n }) {
            const level = (yield* State.get(stock))[item] ?? none;
            const free = level.onHand - level.held;
            if (n > free) return yield* new Short({ item, free });
            const hold = { id: yield* ids.next, item, n, status: "held" as const };
            yield* State.update(holds, (all) => [...all, hold]);
            yield* State.update(stock, (all) => ({
              ...all,
              [item]: { ...level, held: level.held + n },
            }));
            yield* Command.request(timer, { id: hold.id });
            return hold;
          }),
          release: Effect.fnUntraced(function* ({ id }) {
            return (yield* settle(id, "released", false)) ?? (yield* new NoHold({ id }));
          }),
          ship: Effect.fnUntraced(function* ({ id }) {
            const hold = yield* settle(id, "shipped", true);
            if (hold === undefined) return yield* new NoHold({ id });
            return (yield* State.get(stock))[hold.item] ?? none;
          }),
          ...edits.inputs,
        },
      };
    }),
  );
