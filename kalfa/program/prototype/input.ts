// PROTOTYPE, throwaway, never merged. `Input.make`: one message a program reads, declared once. It IS a schema (a
// TaggedStruct), so it also feeds a State, an output or a deferred Tool's answer. It starts bare, with room for what an
// input says beyond its payload; the first such thing is `Input.from`, a marker of who may send it (not enforced here).
import { Schema } from "effect";

/** The annotation key for who may send an input. */
export const FromKey = "prototype/input/from";

/** Declares an input: its tag and its fields. */
export const make = <const Tag extends string, const Fields extends Schema.Struct.Fields>(tag: Tag, fields: Fields) =>
  Schema.TaggedStruct(tag, fields);

/** Marks who may send an input. Pipeable: `Input.make("started", {}).pipe(Input.from("runtime"))`. */
export const from =
  (sender: "runtime" | "anyone") =>
  <S extends Schema.Top>(self: S): S =>
    self.annotate({ [FromKey]: sender } as any) as S;

/** Who may send an input: "anyone" when it says nothing. */
export const senderOf = (input: Schema.Top): "runtime" | "anyone" =>
  ((input.ast.annotations as Record<string, unknown> | undefined)?.[FromKey] as "runtime" | undefined) ?? "anyone";

/**
 * The first message, which the runtime sends once: init is a handler like any other. Today's `Program.init` is not a
 * step, so a Tool in it dies ("used outside a step"); a message is a step, so a hand-off works.
 */
export const Started = make("started", {}).pipe(from("runtime"));
