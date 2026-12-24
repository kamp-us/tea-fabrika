/** A Program is code: named inputs, each with a schema and a step body, and optional background work. */
import type { Effect, Schema } from "effect";
import type { Current } from "./internal.ts";
import type { Process } from "./Process.ts";

export interface Input<S extends Schema.Top, E, R> {
  readonly schema: S;
  readonly handler: (payload: S["Type"]) => Effect.Effect<void, E, R>;
}

export interface Program<Inputs extends { readonly [name: string]: Input<any, any, any> }, R> {
  readonly name: string;
  readonly inputs: Inputs;
  readonly background: ((process: Process<any>) => Effect.Effect<unknown, never, R>) | undefined;
}

export type Any = Program<{ readonly [name: string]: Input<any, any, any> }, any>;

export type InputName<P extends Any> = keyof P["inputs"] & string;
export type Payload<P extends Any, K extends InputName<P>> = P["inputs"][K]["schema"]["Encoded"];
type ErrorOf<I> = I extends Input<any, infer E, any> ? E : never;
type ServicesOf<I> = I extends Input<any, any, infer R> ? R : never;
export type Error<P extends Any> = ErrorOf<P["inputs"][keyof P["inputs"]]>;
export type Services<P extends Any> =
  | Exclude<ServicesOf<P["inputs"][keyof P["inputs"]]>, Current>
  | (P extends Program<any, infer R> ? R : never);

export const input = <S extends Schema.Top, E, R>(
  schema: S,
  handler: (payload: S["Type"]) => Effect.Effect<void, E, R>,
): Input<S, E, R> => ({ schema, handler });

export const make = <const Inputs extends { readonly [name: string]: Input<any, any, any> }, R = never>(
  name: string,
  options: {
    readonly inputs: Inputs;
    readonly background?: (process: Process<Program<Inputs, never>>) => Effect.Effect<unknown, never, R>;
  },
): Program<Inputs, R> => ({ name, inputs: options.inputs, background: options.background as any });
