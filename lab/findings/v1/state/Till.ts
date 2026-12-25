/**
 * Q5. One page, `till`, that counts its saves through a library. The library is taken in one of four shapes:
 * - `cell`: the library makes a state of the kernel itself (`../lib/Tally.ts`).
 * - `kv`: the library knows only Effect's `KeyValueStore`, and the page hands it one kept in the kernel.
 * - `slice`: the library is pure, and the page keeps its value in a state of its own.
 * - `file`: the library knows only `KeyValueStore`, and the page hands it one kept in a file outside the kernel.
 */
import { join } from "node:path";

import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../../author/kalfa.ts";
import * as Undo from "../../edits/lib/Scoped.ts";
import * as Tally from "../lib/Tally.ts";
import * as Kv from "./Kv.ts";
import { fileStore, onKeyValueStore, Pure } from "./tally.ts";

export class Rejected extends Schema.TaggedError<Rejected>()("Rejected", {}) {}
export type Shape = "cell" | "kv" | "slice" | "file";
/** A test sets this to make the handler die after the library wrote, once. */
export const fault = { die: false };

export const Till = Program.make("till", {
  inputs: RpcGroup.make(
    Rpc.make("add", {
      payload: { text: Schema.String, reject: Schema.Boolean },
      success: Schema.Int,
      error: Rejected,
    }),
    Rpc.make("undo", { payload: Undo.Edit, success: Undo.Undone }),
    Rpc.make("peek", { payload: {}, success: Schema.Int }),
  ),
  outputs: {
    count: Schema.Int,
    texts: Schema.Array(Schema.String),
    nextUndo: Undo.Choice,
    written: Schema.Int,
  },
});

export const tillLayer = (shape: Shape, dir: string, named = true) =>
  Till.toLayer(
    Effect.gen(function* () {
      const texts = yield* State.make("texts", {
        schema: Schema.Array(Schema.String),
        defaultValue: () => [],
      });
      // The lines an author writes for the library, by shape.
      const cell = shape === "cell" ? yield* Tally.make("tally") : undefined;
      const kv = shape === "kv" ? yield* Kv.make("kv") : undefined;
      const slice =
        shape === "slice"
          ? yield* State.make("tally", { schema: Pure.Slice, defaultValue: Pure.empty })
          : undefined;
      const stored =
        cell === undefined && slice === undefined
          ? onKeyValueStore(kv?.store ?? fileStore(join(dir, "outside.json")))
          : undefined;
      const tally = cell ??
        stored ?? { bump: State.update(slice!, Pure.bump), count: State.get(slice!) };
      const theirs = cell?.state ?? kv?.state ?? slice;
      const edits = (yield* Undo.make("edits")).over([texts], {
        restores: named && theirs !== undefined ? [theirs] : [],
      });

      return {
        outputs: {
          count: tally.count,
          texts: State.get(texts),
          nextUndo: edits.choice,
          // A write from a read, where no step runs. By a `KeyValueStore` it compiles, since the store's type asks for
          // nothing. By a cell or a slice it does not compile at all (`../types.ts`), so those two give 0 here.
          written: stored === undefined ? Effect.succeed(0) : Effect.as(stored.bump, 1),
        },
        inputs: {
          add: Effect.fnUntraced(function* ({ reject, text }) {
            yield* State.update(texts, (all) => [...all, text]);
            yield* tally.bump;
            if (reject) return yield* new Rejected();
            if (fault.die) {
              fault.die = false;
              return yield* Effect.die(new Error("a bug after the library wrote"));
            }
            return yield* tally.count;
          }),
          undo: ({ edit }) => edits.undoThe(edit),
          peek: () => tally.count,
        },
      };
    }),
  );
