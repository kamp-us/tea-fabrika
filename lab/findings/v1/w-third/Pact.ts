/**
 * The third design. A contract is a value (`Contract.ts`). A program is that contract, a model, libraries and pure
 * handlers. The builder types the model from the libraries' slices, and the handlers from the contract.
 *
 * It runs on the rival's step function (`../rival/Machine.ts`), unchanged: one write after the handler has ended and
 * its answer was checked. What is new is in the types, and in the contract being the authority for every schema.
 */
import type { Schema } from "effect";

import * as Machine from "../rival/Machine.ts";
import type {
  ArgumentOf,
  Contract,
  ErrorOf,
  Events,
  Fields,
  InputSpec,
  Inputs,
  OutputSpec,
  Outputs,
  TypeOf,
} from "./Contract.ts";

export { fail, Failed, type StepInfo } from "../rival/Machine.ts";
export type Whole = Machine.Model;

type Said<E extends Events> = { [K in keyof E]: readonly [K, E[K]["Type"]] }[keyof E];
export interface Next<Own, A, E extends Events> {
  /** The author's keys that change. A library's slice is not the author's to write. */
  readonly model?: Partial<Own>;
  readonly answer: A;
  readonly events?: ReadonlyArray<Said<E>>;
}
export type Handler<M, Own, S extends InputSpec, E extends Events> = (
  model: M,
  payload: TypeOf<S["payload"]>,
) => Next<Own, S["success"]["Type"], E> | Machine.Failed<ErrorOf<S>>;
export type Read<M, S extends OutputSpec> = (
  model: M,
  argument: ArgumentOf<S>,
) => S["schema"]["Type"];

/** A library: a key, a typed slice, what it needs of the model, and the names it adds. */
export interface Lib<K extends string, S, N, LI extends string, LO extends string> {
  readonly key: K;
  readonly use: Machine.Use;
  /** Types only. */
  readonly types?: {
    readonly slice: S;
    readonly needs: N;
    readonly inputs: LI;
    readonly outputs: LO;
  };
}

/**
 * Makes a library. `N` is what it needs of the author's model. Its slice is typed by its schema, in the fold and in
 * every read. A fold is pure and cannot refuse a step.
 */
export const library =
  <N = {}>() =>
  <const K extends string, SS extends Schema.Top, const LO extends string = never>(
    key: K,
    definition: {
      readonly slice: SS;
      readonly init: () => SS["Type"];
      readonly fold?: (
        slice: SS["Type"],
        before: N & Whole,
        after: N & Whole,
        step: Machine.StepInfo,
      ) => SS["Type"];
      readonly outputs?: {
        readonly [P in LO]: (slice: SS["Type"], model: N & Whole, argument: any) => unknown;
      };
    },
  ): Lib<K, SS["Type"], N, never, LO> => {
    const reads = (definition.outputs ?? {}) as Record<
      string,
      (slice: SS["Type"], model: N & Whole, argument: unknown) => unknown
    >;
    return {
      key,
      use: {
        key,
        slice: definition.slice,
        init: definition.init,
        ...(definition.fold === undefined
          ? {}
          : { fold: definition.fold as NonNullable<Machine.Use["fold"]> }),
        outputs: Object.fromEntries(
          Object.entries(reads).map(([name, read]) => [
            name,
            {
              schema: undefined as never, // The contract gives the schema, when the program is made.
              read: (model: Whole, argument: unknown) =>
                read(model[key] as SS["Type"], model as N & Whole, argument),
            },
          ]),
        ),
      },
    };
  };

/** Takes a library written for the rival as it is. Its slice stays unknown to the page. */
export const adopt = <const K extends string, const LI extends string, const LO extends string>(
  use: Machine.Use & { readonly key: K },
  _names: { readonly inputs: ReadonlyArray<LI>; readonly outputs: ReadonlyArray<LO> },
): Lib<K, unknown, {}, LI, LO> => ({ key: use.key, use });

export interface Program<C extends Contract = Contract> extends Machine.Machine {
  readonly contract: C;
  /** The author's handlers, as they were given. */
  readonly handlers: Handlers;
}
type AnyLib = Lib<string, any, any, string, string>;
export interface Handlers {
  readonly inputs: Record<string, (model: any, payload: any) => unknown>;
  readonly outputs: Record<string, (model: any, argument: any) => unknown>;
  /** The keys of libraries that were here before and are gone on purpose. */
  readonly retired?: ReadonlyArray<string>;
}

/** Puts a program together, and checks it against its contract by name. The typed builder ends here. */
export const assemble = <C extends Contract>(
  name: string,
  contract: C,
  fields: Fields,
  init: () => unknown,
  libs: ReadonlyArray<AnyLib>,
  handlers: Handlers,
): Program<C> => {
  const given = {
    inputs: new Set(Object.keys(handlers.inputs)),
    outputs: new Set(Object.keys(handlers.outputs)),
  };
  for (const part of ["inputs", "outputs"] as const) {
    for (const lib of libs)
      for (const tag of Object.keys(lib.use[part] ?? {})) {
        if (!(tag in contract[part]))
          throw new Error(
            `"${name}": the library "${lib.key}" adds "${tag}" to ${part}, and the contract does not declare it`,
          );
        if (given[part].has(tag))
          throw new Error(`"${name}": "${tag}" is declared twice, the second time by "${lib.key}"`);
        given[part].add(tag);
      }
    for (const tag of Object.keys(contract[part]))
      if (!given[part].has(tag))
        throw new Error(
          `"${name}": the contract declares "${tag}" in ${part}, and nothing handles it`,
        );
    for (const tag of Object.keys(handlers[part]))
      if (!(tag in contract[part]))
        throw new Error(`"${name}": "${tag}" is handled, and the contract does not declare it`);
  }
  const machine = Machine.make(name, {
    model: fields,
    init,
    inputs: Object.fromEntries(
      Object.entries(handlers.inputs).map(([tag, run]) => [tag, { ...contract.inputs[tag]!, run }]),
    ),
    outputs: Object.fromEntries(
      Object.entries(handlers.outputs).map(([tag, read]) => [
        tag,
        { schema: contract.outputs[tag]!.schema, read },
      ]),
    ),
    events: contract.events,
    // The contract is the authority: a library's own schemas give way to the contract's.
    uses: libs.map(({ use }) => ({
      ...use,
      inputs: Object.fromEntries(
        Object.entries(use.inputs ?? {}).map(([tag, input]) => [
          tag,
          { ...input, ...contract.inputs[tag]! },
        ]),
      ),
      outputs: Object.fromEntries(
        Object.entries(use.outputs ?? {}).map(([tag, output]) => [
          tag,
          { ...output, schema: contract.outputs[tag]!.schema },
        ]),
      ),
    })),
    ...(handlers.retired === undefined ? {} : { retired: handlers.retired }),
  } as never);
  return { ...machine, contract, handlers };
};

export interface Builder<
  I extends Inputs,
  O extends Outputs,
  E extends Events,
  Own,
  M,
  LI extends string,
  LO extends string,
> {
  /** Adds a library. The model must hold what the library needs, or this line does not compile. */
  readonly use: <K extends string, S, N, I2 extends string, O2 extends string>(
    lib: Lib<K, S, N, I2, O2>,
    ...ok: M extends N ? [] : [problem: "the model lacks what this library reads"]
  ) => Builder<I, O, E, Own, M & { readonly [P in K]: S }, LI | I2, LO | O2>;
  /** One handler for each input and output of the contract that no library gives. No more, no fewer. */
  readonly handlers: (handlers: {
    readonly inputs: { readonly [K in Exclude<keyof I, LI>]: Handler<M, Own, I[K], E> };
    readonly outputs: { readonly [K in Exclude<keyof O, LO>]: Read<M, O[K]> };
    readonly retired?: ReadonlyArray<string>;
  }) => Program<Contract<I, O, E>>;
}

export const program = <I extends Inputs, O extends Outputs, E extends Events>(
  name: string,
  contract: Contract<I, O, E>,
) => ({
  model: <const F extends Fields>(
    fields: F,
    init: () => TypeOf<F>,
  ): Builder<I, O, E, TypeOf<F>, TypeOf<F>, never, never> => {
    const builder = (libs: ReadonlyArray<AnyLib>): unknown => ({
      use: (lib: AnyLib) => builder([...libs, lib]),
      handlers: (handlers: Handlers) => assemble(name, contract, fields, init, libs, handlers),
    });
    return builder([]) as Builder<I, O, E, TypeOf<F>, TypeOf<F>, never, never>;
  },
});
