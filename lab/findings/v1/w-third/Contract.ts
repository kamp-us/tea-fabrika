/**
 * A contract: the inputs, outputs and events of a program, as a plain value of schemas. It holds no handler and
 * imports no code, so a caller may import it alone, and two programs may satisfy it.
 */
import type { Schema } from "effect";

export type Fields = Schema.Struct.Fields;
export type TypeOf<F extends Fields> = Schema.Struct<F>["Type"];
export interface InputSpec {
  readonly payload: Fields;
  readonly success: Schema.Top;
  readonly error?: Schema.Top;
}
export interface OutputSpec {
  readonly schema: Schema.Top;
  /** An output with an argument is still a read, and no step. */
  readonly argument?: Schema.Top;
}
export type Inputs = Record<string, InputSpec>;
export type Outputs = Record<string, OutputSpec>;
export type Events = Record<string, Schema.Top>;
export interface Contract<
  I extends Inputs = Inputs,
  O extends Outputs = Outputs,
  E extends Events = Events,
> {
  readonly inputs: I;
  readonly outputs: O;
  readonly events: E;
}

export const make = <
  const I extends Inputs,
  const O extends Outputs = {},
  const E extends Events = {},
>(spec: {
  readonly inputs: I;
  readonly outputs?: O;
  readonly events?: E;
}): Contract<I, O, E> => ({
  inputs: spec.inputs,
  outputs: (spec.outputs ?? {}) as O,
  events: (spec.events ?? {}) as E,
});

/** Two contracts as one. A name declared by both is refused, by name. */
export const merge = <
  I extends Inputs,
  O extends Outputs,
  E extends Events,
  I2 extends Inputs,
  O2 extends Outputs,
  E2 extends Events,
>(
  a: Contract<I, O, E>,
  b: Contract<I2, O2, E2>,
): Contract<I & I2, O & O2, E & E2> => {
  for (const part of ["inputs", "outputs", "events"] as const)
    for (const name of Object.keys(b[part]))
      if (name in a[part]) throw new Error(`the contract declares "${name}" twice in ${part}`);
  return {
    inputs: { ...a.inputs, ...b.inputs },
    outputs: { ...a.outputs, ...b.outputs },
    events: { ...a.events, ...b.events },
  };
};

export type PayloadOf<C extends Contract, K extends keyof C["inputs"]> = TypeOf<
  C["inputs"][K]["payload"]
>;
export type AnswerOf<
  C extends Contract,
  K extends keyof C["inputs"],
> = C["inputs"][K]["success"]["Type"];
export type ErrorOf<S> = S extends { readonly error: infer X extends Schema.Top }
  ? X["Type"]
  : never;
export type ArgumentOf<S> = S extends { readonly argument: infer X extends Schema.Top }
  ? X["Type"]
  : void;
