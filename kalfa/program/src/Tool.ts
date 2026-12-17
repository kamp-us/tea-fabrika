/**
 * A tool: outside work a step does, declared once with its schemas and its `execute`, whose answer the journal keeps.
 *
 * **Details**
 *
 * Calling a tool with its parameters gives an Effect typed by its success and error schemas and by what `execute` requires. Inside a step,
 * each use is numbered from 1 in the order it starts. The first time a use runs, `execute` gets the parameters and the use's key, and the
 * use's answer, its success or a typed error the tool lists, is kept on the journal before the Effect ends. A step run again after a stop
 * gets those answers back, in the same order, and `execute` does not run again. A defect or an interrupt keeps nothing, so the use runs
 * again with the same key. A tool used outside a step is a defect: `tool <name> was used outside a step`.
 *
 * A test fakes a tool by providing the service its `execute` requires; a tool has no layer of its own.
 */
import { type Effect, Schema } from "effect";

import { type Declared, Key as ToolKey, use } from "./internal/tool.ts";

/**
 * The key a use's outside work gets: 1 to 255 letters, digits, `-`, `_`, `.` and `:`, a Ledger entry id as it is. It is the same each time
 * that use runs, and differs for every other use of the same process.
 *
 * @category models
 */
export const Key = ToolKey;

export type Key = typeof Key.Type;

/**
 * A schema a tool saves with: it needs no service, so any journal can keep it, as a state's schema.
 *
 * @category models
 */
// biome-ignore lint/suspicious/noExplicitAny: a tool takes any schema whose encoding and decoding need no service
export type Saving = Schema.Codec<any, any, never, never>;

/**
 * A tool. Calling it with its parameters gives one use.
 *
 * @category models
 */
export interface Tool<
  Name extends string,
  P extends Saving,
  S extends Saving,
  E extends Saving,
  R,
> {
  (params: P["Type"]): Effect.Effect<S["Type"], E["Type"], R>;
  readonly name: Name;
  readonly parameters: P;
  readonly success: S;
  readonly error: E;
}

/**
 * Declares a tool. `success` is `Schema.Void` and `error` is `Schema.Never` when left out. `execute` gets the parameters and the use's key.
 *
 * @category constructors
 */
export const make = <
  const Name extends string,
  P extends Saving,
  S extends Saving = typeof Schema.Void,
  E extends Saving = typeof Schema.Never,
  R = never,
>(
  name: Name,
  options: {
    readonly parameters: P;
    readonly success?: S;
    readonly error?: E;
    readonly execute: (params: P["Type"], key: Key) => Effect.Effect<S["Type"], E["Type"], R>;
  },
): Tool<Name, P, S, E, R> => {
  const declared: Declared = {
    name,
    parameters: options.parameters,
    success: options.success ?? Schema.Void,
    error: options.error ?? Schema.Never,
    execute: options.execute,
  };
  const tool = (params: P["Type"]) => use(declared, params);

  // `name` on a function cannot be assigned, only defined, and defining loses the types, so they are named here: the use erases the
  // tool's types, and this signature, checked against `execute` and the schemas above, gives them back.
  return Object.defineProperties(tool, {
    name: { value: name, enumerable: true },
    parameters: { value: declared.parameters, enumerable: true },
    success: { value: declared.success, enumerable: true },
    error: { value: declared.error, enumerable: true },
  }) as Tool<Name, P, S, E, R>;
};
