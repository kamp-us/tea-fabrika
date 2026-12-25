/**
 * What Undo adds to a program's contract, as data: two inputs and two outputs. A caller can import this with no code
 * of the library. An author joins it to a declaration with upstream's `RpcGroup.merge` and one spread.
 */
import { Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

export const Choice = Schema.Union([
  Schema.TaggedStruct("Empty", {}),
  Schema.TaggedStruct("Blocked", { of: Schema.String, reason: Schema.String }),
  Schema.TaggedStruct("Ready", { of: Schema.String, edit: Schema.String }),
]);
export const inputs = RpcGroup.make(
  Rpc.make("undo", {
    payload: { edit: Schema.String },
    success: Schema.Literals(["undone", "changed", "blocked"]),
  }),
  Rpc.make("redo", {
    payload: { edit: Schema.String },
    success: Schema.Literals(["redone", "changed", "blocked"]),
  }),
);
export const outputs = { nextUndo: Choice, nextRedo: Choice };
