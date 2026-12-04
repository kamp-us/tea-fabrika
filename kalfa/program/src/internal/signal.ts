import { type Schema, SchemaAST } from "effect";
import { Exit, type ExitReason, type ExitSignal } from "./schemas.ts";

/** How one signal reaches a receiver: a linked pid ended with a reason, or someone sent `exit`. */
export type Arrival =
  | { readonly _tag: "link"; readonly reason: ExitReason }
  | { readonly _tag: "exit"; readonly signal: ExitSignal };

/** What the receiver does with it: nothing, read it as an Exit message, or end now with a reason. */
type Landing =
  | { readonly _tag: "ignore" }
  | { readonly _tag: "trap"; readonly reason: ExitReason }
  | { readonly _tag: "end"; readonly reason: ExitReason };

/**
 * How a signal lands, by OTP's rule: `kill` ends the receiver as `killed`, trapped or not; a receiver that traps reads every other signal as
 * an Exit; one that does not ends with the signal's reason, but a partner's `normal` end changes nothing.
 */
export const land = (arrival: Arrival, traps: boolean): Landing => {
  if (arrival._tag === "exit" && arrival.signal === "kill") {
    return { _tag: "end", reason: { _tag: "killed" } };
  }

  const reason: ExitReason = arrival._tag === "exit" ? { _tag: "shutdown" } : arrival.reason;

  if (traps) {
    return { _tag: "trap", reason };
  }

  return reason._tag === "normal" ? { _tag: "ignore" } : { _tag: "end", reason };
};

/** True when `ast` is the exit message's own, or a union that lists it at any depth. */
const lists = (ast: SchemaAST.AST): boolean => ast === Exit.ast || (SchemaAST.isUnion(ast) && ast.types.some(lists));

/**
 * Whether a program traps exits: its input schema lists the exit message, alone or in a union at any depth. The check is by the schema
 * itself, never by whether an Exit fits: a program with its own message tagged `EXIT` does not trap by chance.
 */
export const traps = (input: Schema.Top | undefined): boolean => input !== undefined && lists(input.ast);
