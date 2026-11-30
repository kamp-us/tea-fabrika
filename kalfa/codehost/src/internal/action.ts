/**
 * The actions an access grant may open, in the glossary's order. It sits apart from `AccessGrant.ts` so `Errors.ts` can name them with no import
 * cycle: `AccessGrant.ts` imports the errors, and the errors import only this file.
 */
import { Schema } from "effect";

/**
 * Every action, in the glossary's order: the order an ask and a grant keep their actions in.
 *
 * @category models
 */
export const ACTIONS = [
  "read",
  "push",
  "open",
  "close",
  "postCheck",
  "comment",
  "putRefRule",
  "putHostSettings",
] as const;

/**
 * Schema for one thing an access grant lets its holder do.
 *
 * @category models
 */
export const Action = Schema.Literals(ACTIONS);

export type Action = typeof Action.Type;

/**
 * The actions of a list that are in `ACTIONS`, each once, in the order of `ACTIONS`.
 *
 * @category conversions
 */
export const ordered = (actions: ReadonlyArray<Action>): ReadonlyArray<Action> =>
  ACTIONS.filter((action) => actions.includes(action));
