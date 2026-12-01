/**
 * The actions an access grant may open, in the glossary's order. It sits apart from `AccessGrant.ts` so `Errors.ts` can name them with no import
 * cycle: `AccessGrant.ts` imports the errors, and the errors import only this file.
 */
import { Schema, SchemaGetter } from "effect";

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
  "putRepositoryVariable",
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

const isActionList = Schema.is(Schema.Array(Action));

// At least one action, each in `ACTIONS`, with no repeat and in its order: the list is its own `ordered` form.
const isActions = (input: unknown): input is ReadonlyArray<Action> => {
  if (!isActionList(input) || input.length === 0) {
    return false;
  }

  const kept = ordered(input);

  return kept.length === input.length && kept.every((action, index) => action === input[index]);
};

// Any actions, at least one: what a generated list is drawn from (`ordered` then drops repeats and puts them in order), and the JSON form, so
// JSON and its JSON Schema stay a non-empty array of actions.
const ActionList = Schema.Array(Action).check(Schema.isMinLength(1));

/**
 * Schema for the actions of an ask or a grant: at least one, with no repeat, in the order of `ACTIONS`. Two equal lists are then the same bytes.
 *
 * **Details**
 *
 * A declaration, so it names its own generator: a drawn list put through `ordered`, which every draw passes and which reaches every length 1 to 8.
 * Its JSON form and JSON Schema are a non-empty array of actions. The check stays the authority: a generated or read list is checked like any other.
 *
 * @category models
 */
export const Actions = Schema.declare(isActions, {
  expected: "actions: at least one, with no repeat, in the glossary's order",
  // An ordered list is already a drawn one, so encoding passes it through.
  toCodecArbitrary: () =>
    Schema.link<ReadonlyArray<Action>>()(ActionList, {
      decode: SchemaGetter.transform(ordered),
      encode: SchemaGetter.passthrough(),
    }),
  // The JSON form is the list itself; the declaration's own check still runs on what it reads.
  toCodecJson: () =>
    Schema.link<ReadonlyArray<Action>>()(ActionList, {
      decode: SchemaGetter.passthrough(),
      encode: SchemaGetter.passthrough(),
    }),
});

export type Actions = typeof Actions.Type;
