/**
 * Which stretch of time an answer is about. The command's flags and the page's address go through this one parser.
 */
import { DateTime, Option, Result, Schema } from "effect";

/** The last 24 hours or 7 days before GitHub was read, or two set times. */
export type Window =
  | { readonly _tag: "Last"; readonly span: "24h" | "7d" }
  | { readonly _tag: "Between"; readonly from: DateTime.Utc; readonly to: DateTime.Utc };

/** Merges at or after `from` and before `to`. */
export interface Stretch {
  readonly from: DateTime.Utc;
  readonly to: DateTime.Utc;
}

export class BadWindow extends Schema.TaggedError<BadWindow>()("BadWindow", {
  message: Schema.String,
}) {}

/** The words a person or an address gives. A missing one is left out. */
export interface Words {
  readonly window?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

/** Reads the words, or says which forms are good. No word at all is the last 24 hours. */
export const parse = (_words: Words): Result.Result<Window, BadWindow> => {
  throw new Error("not built");
};

/** The two times of a window. "24 hours" ends when GitHub was read, not when someone looks. */
export const resolve = (_window: Window, _readAt: DateTime.Utc): Stretch => {
  throw new Error("not built");
};
