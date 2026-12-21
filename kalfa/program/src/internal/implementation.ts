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
import type { ListedAnswers } from "./deferred.ts";
import type { Args, Parts } from "./parts.ts";
import type { Start } from "./process.ts";
import { declaredStates } from "./step.ts";
import { Timeout } from "./timers.ts";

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
type ForWork<D extends Declaration> =
  | Needs<D>
  | State.Any
  | State.Write
  | Listed<InputsOf<D> | ListedAnswers<InputSchema<D>>>;
type Work<D extends Declaration, R = never> = Effect.Effect<void, unknown, ForWork<D> | R>;

type Projection<D extends Declaration> = (
  given: Given<D>,
) => Effect.Effect<Values<D["outputs"]>, never, State.Any>;

type Handlers<D extends Declaration, T> = {
  readonly states?: readonly State.Any[];
  readonly init?: (given: Given<D>) => Work<D, T>;
  readonly inputs: {
    readonly [K in keyof D["inputs"]]: (
      data: D["inputs"][K]["Type"],
      given: Given<D>,
    ) => Work<D, Step | T>;
  };
};

/**
 * The handlers of one declaration. With a `timeout` handler, the program's own timers run it, one step each, so its init and its steps may
 * set and cancel them. Without one, neither may.
 */
export type Setup<D extends Declaration> = (
  | (Handlers<D, never> & { readonly timeout?: undefined })
  | (Handlers<D, Listed<Timeout>> & {
      /** One fired timer of this process, as one step: its ref and the point it was set for. */
      readonly timeout: (timeout: Timeout, given: Given<D>) => Work<D, Step | Listed<Timeout>>;
    })
) &
  (keyof D["outputs"] extends never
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
  readonly timeout?: unknown;
  readonly outputs?: unknown;
}

/** The steps of a setup: one per input, and the timeout handler when it has one. */
type Steps<S extends Callbacks> = S["inputs"][keyof S["inputs"]] | S["timeout"];

export type SetupServices<S extends Callbacks> = ServicesOf<S["init"] | Steps<S> | S["outputs"]>;
export type InitErrors<S extends Callbacks> = ErrorsOf<S["init"]>;
export type StepErrors<S extends Callbacks> = ErrorsOf<Steps<S>>;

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
  if (saved && Array.isArray(saved.states)) saved.states = [...saved.states];
  implementations.set(implementation, {
    declaration,
    setup: saved === undefined ? undefined : { ...saved, inputs: snapshot(own(setup, "inputs")) },
  });
  return implementation;
};

const structOf = (fields: Fields) =>
  Object.keys(fields).length === 0 ? undefined : Schema.Struct(fields);

/** The program's messages: one case per declared input, and the `Timeout` when it handles its own timers. */
const inputOf = (fields: Fields, timers: boolean) => {
  const cases: Array<Schema.Top> = Object.entries(fields).map(([name, body]) =>
    Schema.TaggedStruct(name, { data: body }),
  );
  if (timers) cases.push(Timeout);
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

  const declared = own(found.setup, "states");
  const states = new Map<string, State.Any>();
  if (declared !== undefined) {
    if (!Array.isArray(declared)) return Result.fail(invalid("handler", "states"));
    for (const state of declared) {
      if (!declaredStates.has(state) || states.has(state.name))
        return Result.fail(invalid("handler", "states"));
      states.set(state.name, state);
    }
  }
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
  // A declared input named `timeout` would decode as the same tag as a timer.
  const timeout = own(found.setup, "timeout");
  if (
    timeout !== undefined &&
    (typeof timeout !== "function" || Object.hasOwn(spec.inputs, "timeout"))
  )
    return Result.fail(invalid("handler", "timeout"));
  const onTimeout = timeout as Handler | undefined;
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
    ...(declared === undefined ? {} : { states }),
    declaration: spec,
    args,
    input: inputOf(spec.inputs, onTimeout !== undefined),
    inputFields: spec.inputs,
    init: init as Body | undefined,
    step:
      handlers.size === 0 && onTimeout === undefined
        ? undefined
        : (message, given) => {
            const { _tag, data } = message as Cases<Fields>;
            return onTimeout !== undefined && _tag === "timeout"
              ? onTimeout(message, given)
              : handlers.get(_tag)!(data, given);
          },
    output: outputs === undefined ? undefined : (output as Body),
    outputs,
    checkArgs,
    prepare,
  });
};
