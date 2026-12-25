/**
 * Q10. A library that must refuse, by upstream's `RpcMiddleware`. Its failure is declared: it joins the failures of
 * every input it is put on. `group.middleware(M)` covers the inputs added to the group until that point, so the place
 * of `.middleware` and `.merge` on the page says which inputs a library may refuse.
 */
import { Context, Effect, Schema } from "effect";
import { Rpc, RpcGroup, RpcMiddleware } from "effect/rpc";

import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../edits/lib/Scoped.ts";
import * as UndoContract from "../candidate2/UndoContract.ts";
import * as Fold from "./Fold3.ts";
import { Program, State } from "./kalfa.ts";

export class Denied extends Schema.TaggedError<Denied>()("Denied", { input: Schema.String }) {}
export class Full extends Schema.TaggedError<Full>()("Full", { limit: Schema.Int }) {}
/** A permission check: when the vault is locked, an input under it is denied. */
export class Permission extends RpcMiddleware.Service<Permission>()("Permission", {
  error: Denied,
}) {}
/** A hard quota: when the trail is full, an input under it is refused. */
export class Quota extends RpcMiddleware.Service<Quota>()("Quota", { error: Full }) {}

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
const own = RpcGroup.make(Rpc.make("save", { payload: { text: Schema.String }, success: Note }));
const lock = RpcGroup.make(
  Rpc.make("lock", { payload: { on: Schema.Boolean }, success: Schema.Boolean }),
);
const outputs = { notes: Schema.Array(Note), lines: Schema.Int, ...UndoContract.outputs };

/** `save` is under both checks. Undo and `lock` are under neither: a reader can always take an edit back. */
export const Vault = Program.make("vault", {
  inputs: own.middleware(Permission).middleware(Quota).merge(UndoContract.inputs, lock),
  outputs,
});
/** The same page with Undo under the checks too. One word moved on the page. */
export const VaultStrict = Program.make("vault", {
  inputs: own.merge(UndoContract.inputs).middleware(Permission).middleware(Quota).merge(lock),
  outputs,
});
/** A test sets these: the permission check dies, or its code is left out. */
export const fault = { die: false, noCode: false };

const code = (limit: number) =>
  Effect.gen(function* () {
    const notes = yield* State.make("notes", {
      schema: Schema.Array(Note),
      defaultValue: () => [],
    });
    const locked = yield* State.make("locked", {
      schema: Schema.Boolean,
      defaultValue: () => false,
      reversible: false,
    });
    const ids = yield* Sequence.make("ids");
    const edits = (yield* Undo.make("edits")).over([notes], { restores: [] });
    // The quota as two parts: a fold that counts and cannot refuse, and a check that reads the count and can.
    const trail = yield* Fold.make("trail", {
      schema: Schema.Int,
      init: () => 0,
      over: { notes },
      fold: (lines, step) => (step.changed.length > 0 ? lines + 1 : lines),
    });
    const permission = Permission.of(
      (effect, { rpc }) =>
        Effect.gen(function* () {
          if (fault.die) return yield* Effect.die(new Error("permission: a bug in the library"));
          if (yield* State.get(locked)) return yield* new Denied({ input: rpc._tag });
          return yield* effect;
        }) as never,
    );
    const quota = Quota.of(
      (effect) =>
        Effect.flatMap(trail.value, (lines) =>
          lines >= limit ? Effect.fail(new Full({ limit })) : effect,
        ) as never,
    );
    return {
      middleware: fault.noCode
        ? Context.make(Quota, quota)
        : Context.make(Permission, permission).pipe(Context.add(Quota, quota)),
      outputs: { notes: State.get(notes), lines: trail.value, ...edits.outputs },
      reads: {},
      inputs: {
        save: Effect.fnUntraced(function* ({ text }) {
          const note = { id: yield* ids.next, text };
          yield* State.update(notes, (all) => [...all, note]);
          return note;
        }),
        lock: ({ on }: { readonly on: boolean }) => Effect.as(State.set(locked, on), on),
        ...edits.inputs,
      },
    };
  });
/** The code is checked against the first page. The strict page has the same handlers and other failures. */
export const vaultLayer = (strict = false, limit = 100) =>
  strict ? VaultStrict.toLayer(code(limit) as never) : Vault.toLayer(code(limit));
