/**
 * A tool: outside work a step does, declared once with its schemas and its `execute`, whose answer the journal keeps.
 *
 * **Details**
 *
 * Calling a quick tool made with `make` gives an Effect typed by its success and error schemas and by what `execute` requires. Inside a step,
 * each use is numbered from 1 in the order it starts. The first time a use runs, `execute` gets the parameters and the use's key, and the
 * use's answer, its success or a typed error the tool lists, is kept on the journal before the Effect ends. A step run again after a stop
 * gets those answers back, in the same order, and `execute` does not run again. A defect or an interrupt keeps nothing, so the use runs
 * again with the same key. A tool used outside a step is a defect: `tool <name> was used outside a step`.
 *
 * A deferred tool returns after handing off the work. List its `answer` schema among the program's inputs.
 * Return its token with `succeed` or `fail` to start a later step. The token identifies a use. The sender needs separate authorization.
 *
 * A test fakes a tool by providing the service its `execute` requires. A tool has no layer of its own.
 */
import { type Effect, Schema } from "effect";

import { type AnswerSchema, bind, TokenId } from "./internal/deferred.ts";
import { verifySend, type Declared, Key as ToolKey, use, handOff } from "./internal/tool.ts";
import type { Listed } from "./Program.ts";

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
    readonly [verifySend]?: Declared[typeof verifySend];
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
    [verifySend]: options[verifySend],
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

declare const types: unique symbol;

/** A deferred use's identity. Only the name and random id travel with it. */
export interface Token<N extends string, A, B> {
  readonly tool: N;
  readonly id: typeof TokenId.Type;
  readonly [types]: { readonly success: A; readonly error: B };
}

/** The message a deferred use answers with. */
export interface Answer<N extends string, A, B> {
  readonly _tag: "tool_answer";
  readonly token: Token<N, A, B>;
  readonly result:
    | { readonly _tag: "success"; readonly value: A }
    | { readonly _tag: "failure"; readonly error: B };
}

/** Makes a success message for one use. */
export const succeed = <N extends string, A, B>(
  token: Token<N, A, B>,
  value: NoInfer<A>,
): Answer<N, A, B> => ({ _tag: "tool_answer", token, result: { _tag: "success", value } });

/** Makes a failure message for one use. */
export const fail = <N extends string, A, B>(
  token: Token<N, A, B>,
  error: NoInfer<B>,
): Answer<N, A, B> => ({ _tag: "tool_answer", token, result: { _tag: "failure", error } });

/** List the answer among the program's inputs. A use returns once the work has been handed off. */
export interface Deferred<
  N extends string,
  P extends Saving,
  S extends Saving,
  E extends Saving,
  R,
> {
  (params: P["Type"]): Effect.Effect<void, never, R | Listed<Answer<N, S["Type"], E["Type"]>>>;
  readonly name: N;
  readonly parameters: P;
  readonly success: S;
  readonly error: E;
  readonly token: Schema.Codec<
    Token<N, S["Type"], E["Type"]>,
    { readonly tool: N; readonly id: string }
  >;
  readonly answer: AnswerSchema<Answer<N, S["Type"], E["Type"]>, R>;
}

/**
 * Declares a deferred tool. A listed hand-off failure becomes an answer. Otherwise each wake sends
 * the same work with the same key and token until the answer arrives.
 */
export const deferred = <
  const N extends string,
  P extends Saving,
  S extends Saving = typeof Schema.Void,
  E extends Saving = typeof Schema.Never,
  F = never,
  R = never,
>(
  name: N,
  options: {
    readonly parameters: P;
    readonly success?: S;
    readonly error?: E;
    readonly execute: (
      params: P["Type"],
      key: Key,
      token: Token<N, S["Type"], E["Type"]>,
    ) => Effect.Effect<void, F, R>;
  },
): Deferred<N, P, S, E, R> => {
  const success = options.success ?? Schema.Void;
  const error = options.error ?? Schema.Never;
  const token = Schema.Struct({ tool: Schema.Literal(name), id: TokenId });
  const result = Schema.Union([
    Schema.TaggedStruct("success", { value: success }),
    Schema.TaggedStruct("failure", { error }),
  ]);
  const declared = bind(
    { name, parameters: options.parameters, error, execute: options.execute },
    Schema.TaggedStruct("tool_answer", { token, result }),
  );
  const tool = (params: P["Type"]) => handOff(declared, params);
  // As for make, expose the types erased inside the run, including the token's type-only fields.
  return Object.defineProperties(tool, {
    name: { value: name, enumerable: true },
    parameters: { value: options.parameters, enumerable: true },
    success: { value: success, enumerable: true },
    error: { value: error, enumerable: true },
    token: { value: token, enumerable: true },
    answer: { value: declared.answer, enumerable: true },
  }) as Deferred<N, P, S, E, R>;
};
