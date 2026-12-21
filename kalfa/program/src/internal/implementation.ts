import { Effect, Option, Result, Schema } from "effect";

import type { Listed } from "../Program.ts";
import type * as State from "../State.ts";
import type { Step } from "../Step.ts";
import {
  type Cases,
  checkedOf,
  type Declaration,
  type Fields,
  type InvalidProgram,
  invalid,
  matchesProvider,
  type Needs,
  own,
  type Values,
} from "./declaration.ts";
import type { ListedAnswers, RetryServices } from "./deferred.ts";
import type { Args, Parts } from "./parts.ts";
import type { Start } from "./process.ts";

export type ArgsOf<D extends Declaration> = keyof D["args"] extends never
  ? never
  : Values<D["args"]>;
export type InputsOf<D extends Declaration> = Cases<D["inputs"]>;
export type OutputsOf<D extends Declaration> = keyof D["outputs"] extends never
  ? never
  : Values<D["outputs"]>;

type Given<D extends Declaration> = [ArgsOf<D>] extends [never]
  ? Record<never, never>
  : { readonly args: ArgsOf<D> };

type InputSchema<D extends Declaration> = D["inputs"][keyof D["inputs"]];
export type BoundServices<D extends Declaration> = Needs<D> | RetryServices<InputSchema<D>>;
type ForWork<D extends Declaration> =
  | BoundServices<D>
  | State.Any
  | State.Write
  | Listed<InputsOf<D> | ListedAnswers<InputSchema<D>>>;
type Work<D extends Declaration, R = never> = Effect.Effect<void, unknown, ForWork<D> | R>;

type Projection<D extends Declaration> = (
  given: Given<D>,
) => Effect.Effect<Values<D["outputs"]>, never, State.Any>;

export type Setup<D extends Declaration> = {
  readonly init?: (given: Given<D>) => Work<D>;
  readonly inputs: {
    readonly [K in keyof D["inputs"]]: (
      data: D["inputs"][K]["Type"],
      given: Given<D>,
    ) => Work<D, Step>;
  };
} & (keyof D["outputs"] extends never
  ? { readonly outputs?: Projection<D> }
  : { readonly outputs: Projection<D> });

type ServicesOf<F> = F extends (
  ...args: ReadonlyArray<never>
) => Effect.Effect<unknown, unknown, infer R>
  ? R
  : never;
type ErrorsOf<F> = F extends (
  ...args: ReadonlyArray<never>
) => Effect.Effect<unknown, infer E, unknown>
  ? E
  : never;
interface Callbacks {
  readonly init?: unknown;
  readonly inputs: object;
  readonly outputs?: unknown;
}

export type SetupServices<S extends Callbacks> = ServicesOf<
  S["init"] | S["inputs"][keyof S["inputs"]] | S["outputs"]
>;
export type InitErrors<S extends Callbacks> = ErrorsOf<S["init"]>;
export type StepErrors<S extends Callbacks> = ErrorsOf<S["inputs"][keyof S["inputs"]]>;

declare const ImplementationTypeId: unique symbol;

/** The opaque handlers for one exact declaration. */
export interface Implementation<D, S> {
  readonly [ImplementationTypeId]: { readonly declaration: D; readonly setup: S };
}

const snapshot = (value: unknown) =>
  typeof value === "object" && value !== null
    ? Object.fromEntries(Reflect.ownKeys(value).map((key) => [key, own(value, key)]))
    : undefined;

const implementations = new WeakMap<
  object,
  { readonly declaration: unknown; readonly setup: unknown }
>();

/** Records an implementation's callbacks without running them. The declaration supplies their types. */
export const implement: <const D extends Declaration, const S extends Setup<NoInfer<D>>>(
  declaration: D,
  setup: S,
) => Implementation<D, S> = (declaration: object, setup: unknown): any => {
  const implementation = Object.freeze({});
  const saved = snapshot(setup);
  implementations.set(implementation, {
    declaration,
    setup: saved === undefined ? undefined : { ...saved, inputs: snapshot(own(setup, "inputs")) },
  });
  return implementation;
};

const structOf = (fields: Fields) =>
  Object.keys(fields).length === 0 ? undefined : Schema.Struct(fields);

const inputOf = (fields: Fields) => {
  const cases = Object.entries(fields).map(([name, body]) =>
    Schema.TaggedStruct(name, { data: body }),
  );
  const first = cases[0];
  return cases.length > 1 ? Schema.Union(cases) : first;
};

type Body = (given: object) => Effect.Effect<unknown, unknown, unknown>;
type Handler = (data: unknown, given: object) => Effect.Effect<unknown, unknown, unknown>;

export const partsFrom = (entry: unknown): Result.Result<Parts, InvalidProgram> => {
  const declaration = own(entry, "declaration");
  const implementation = own(entry, "implementation");
  const found =
    typeof implementation === "object" && implementation !== null
      ? implementations.get(implementation)
      : undefined;
  if (found === undefined || found.declaration !== declaration) {
    return Result.fail(invalid("implementation", "implementation"));
  }

  const checked = checkedOf(declaration);
  if (Result.isFailure(checked)) return Result.fail(checked.failure);
  const { declaration: spec, needs } = checked.success;

  const inputs = own(found.setup, "inputs");
  if (typeof inputs !== "object" || inputs === null)
    return Result.fail(invalid("handler", "inputs"));
  const handlers = new Map<string, Handler>();
  for (const name of Object.keys(spec.inputs)) {
    const handler = own(inputs, name);
    if (typeof handler !== "function") return Result.fail(invalid("handler", "inputs", name));
    handlers.set(name, handler as Handler);
  }
  for (const name of Reflect.ownKeys(inputs)) {
    if (typeof name !== "string") return Result.fail(invalid("handler", "inputs"));
    if (!handlers.has(name)) return Result.fail(invalid("handler", "inputs", name));
  }

  const init = own(found.setup, "init");
  if (init !== undefined && typeof init !== "function")
    return Result.fail(invalid("handler", "init"));
  const output = own(found.setup, "outputs");
  const outputs = structOf(spec.outputs);
  if ((output !== undefined || outputs !== undefined) && typeof output !== "function") {
    return Result.fail(invalid("handler", "outputs"));
  }

  const args = structOf(spec.args);
  const accepts =
    args === undefined
      ? undefined
      : Schema.decodeUnknownOption(Schema.toType(args), {
          onExcessProperty: "error",
        });
  const checkArgs = (args: Args, count?: number): Result.Result<void, InvalidProgram> => {
    const fits =
      accepts === undefined
        ? args === undefined && (count ?? 0) === 0
        : (count ?? 1) === 1 && Option.isSome(accepts(args));
    return fits ? Result.void : Result.fail(invalid("args", "args"));
  };
  const prepare = Effect.fnUntraced(function* (start: Start) {
    yield* Effect.fromResult(checkArgs(start.args, start.argumentCount));
    for (const [index, need] of needs.entries()) {
      const provided = yield* Effect.serviceOption(need.service);
      if (Option.isNone(provided) || !matchesProvider(provided.value, need)) {
        return yield* invalid("service", "needs", String(index));
      }
    }
  });

  return Result.succeed({
    name: spec.name,
    args,
    input: inputOf(spec.inputs),
    inputFields: spec.inputs,
    init: init as Body | undefined,
    step:
      handlers.size === 0
        ? undefined
        : (message, given) => {
            const { _tag, data } = message as Cases<Fields>;
            return handlers.get(_tag)!(data, given);
          },
    output: outputs === undefined ? undefined : (output as Body),
    outputs,
    checkArgs,
    prepare,
  });
};
