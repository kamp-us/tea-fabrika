/**
 * Q6, the second program that is not Notes: accounts kept one state each (a family), a transfer over two of them, and a
 * rule that a transfer never changes the total. `balance` is a read that needs an argument.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Step } from "../../../candidates/joined/kalfa/index.ts";
import { Program, State } from "../../author/kalfa.ts";
import * as Undo from "../../edits/lib/Scoped.ts";

export class Short extends Schema.TaggedError<Short>()("Short", { has: Schema.Int }) {}
export class NoAccount extends Schema.TaggedError<NoAccount>()("NoAccount", {
  id: Schema.String,
}) {}
/** A test sets this: the transfer then pays out and takes nothing, as a bug would. */
export const fault = { mints: false };

export const Bank = Program.make("bank", {
  inputs: RpcGroup.make(
    Rpc.make("open", { payload: { id: Schema.String, amount: Schema.Int }, success: Schema.Int }),
    Rpc.make("transfer", {
      payload: { from: Schema.String, to: Schema.String, amount: Schema.Int },
      success: Schema.Int,
      error: Schema.Union([Short, NoAccount]),
    }),
    // A read with an argument. An output cannot take one, so it is an input, and each read is a step on record.
    Rpc.make("balance", { payload: { id: Schema.String }, success: Schema.Int, error: NoAccount }),
    Rpc.make("undo", { payload: Undo.Edit, success: Undo.Undone }),
  ),
  outputs: {
    total: Schema.Int,
    balances: Schema.Record(Schema.String, Schema.Int),
    nextUndo: Undo.Choice,
  },
  recover: "refuse",
});

export const bankLayer = (rule: "local" | "older", memory: "closure" | "state" = "state") =>
  Bank.toLayer(
    Effect.gen(function* () {
      const account = yield* State.family("accounts", {
        schema: Schema.Int,
        defaultValue: () => 0,
      });
      // A family cannot be listed, so the page keeps the ids itself.
      const ids = yield* State.make("ids", {
        schema: Schema.Array(Schema.String),
        defaultValue: () => [],
      });
      // Undo is given states. A family is not one.
      const edits = (yield* Undo.make("edits")).over(
        [ids],
        rule === "local" ? { restores: [] } : {},
      );
      const balances = Effect.flatMap(State.get(ids), (all) =>
        Effect.map(
          Effect.forEach(all, (id) =>
            Effect.map(State.get(account(id)), (amount) => [id, amount] as const),
          ),
          (pairs) => Object.fromEntries(pairs),
        ),
      );
      const total = Effect.map(balances, (all) =>
        Object.values(all).reduce((sum, amount) => sum + amount, 0),
      );
      const known = Effect.fnUntraced(function* (id: string) {
        if (!(yield* State.get(ids)).includes(id)) return yield* new NoAccount({ id });
        return account(id);
      });
      // The rule, as a watcher: no step named `transfer` may change the total. A watcher is given the step's changes as
      // patches and not the values before, so the page has to remember the last total itself. `closure` remembers it in
      // a variable, which a reopen forgets. `state` keeps it in a state that the watcher writes.
      let before = 0;
      const last = yield* State.make("total-seen", {
        schema: Schema.Int,
        defaultValue: () => 0,
        reversible: false,
      });
      yield* Step.after("total-is-kept", (step) =>
        Effect.gen(function* () {
          const now = yield* total;
          const was = memory === "closure" ? before : yield* State.get(last);
          before = now;
          if (step.name === "transfer" && now !== was)
            return yield* new Step.StepRefused({
              reason: `a transfer changed the total from ${was} to ${now}`,
            });
          if (memory === "state" && now !== was) yield* State.set(last, now);
        }),
      );
      return {
        outputs: { total, balances, nextUndo: edits.choice },
        inputs: {
          open: Effect.fnUntraced(function* ({ amount, id }) {
            yield* State.update(ids, (all) => (all.includes(id) ? all : [...all, id]));
            yield* State.set(account(id), amount);
            return amount;
          }),
          transfer: Effect.fnUntraced(function* ({ amount, from, to }) {
            const [source, target] = [yield* known(from), yield* known(to)];
            const has = yield* State.get(source);
            if (has < amount) return yield* new Short({ has });
            if (!fault.mints) yield* State.set(source, has - amount);
            yield* State.update(target, (n) => n + amount);
            return has - amount;
          }),
          balance: ({ id }) => Effect.flatMap(known(id), State.get),
          undo: ({ edit }) => edits.undoThe(edit),
        },
      };
    }),
  );
