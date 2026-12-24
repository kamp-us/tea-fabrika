/**
 * A program is a named record of inputs. An input is a payload schema, the events it may say, and a handler that
 * returns the events it says. A library that wants to add inputs exports a record to spread in.
 */
import { Effect, type Schema } from "effect";
import type { Reads, Writes } from "./Step.ts";

/** An event is any schema whose values carry a `_tag`, such as a `Schema.TaggedClass`. */
export type Event = Schema.Codec<{ readonly _tag: string }, any>;

/**
 * What a handler returns: one event or a list of them. An input with an empty `says` returns nothing. An input that
 * says events must return: to say nothing this time, return `[]`. So a forgotten `return` does not compile.
 */
export type Said<Says extends Event> = [Says] extends [never] ? void : Says["Type"] | ReadonlyArray<Says["Type"]>;

export interface Input<Payload extends Schema.Codec<any, any>, Says extends Event, E, R> {
  readonly payload: Payload;
  readonly says: ReadonlyArray<Says>;
  readonly description: string | undefined;
  readonly handler: (payload: Payload["Type"]) => Effect.Effect<Said<Says>, E, R>;
}
export type AnyInput = Input<any, any, any, any>;
export type Inputs = Readonly<Record<string, AnyInput>>;

export type SaysOf<I> = I extends Input<any, infer Says, any, any> ? Says : never;
export type ErrorOf<I> = I extends Input<any, any, infer E, any> ? E : never;
export type ServicesOf<I> = I extends Input<any, any, any, infer R> ? R : never;
/** What a process of these inputs needs from its host: every handler's requirement but the step itself. */
export type Services<Ins extends Inputs> = Exclude<ServicesOf<Ins[keyof Ins]>, Reads | Writes>;

export const input = <
  Payload extends Schema.Codec<any, any>,
  const Says extends ReadonlyArray<Event>,
  Eff extends Effect.Effect<any, any, any>,
>(
  options: { readonly payload: Payload; readonly says: Says; readonly description?: string },
  handler: (payload: Payload["Type"]) => Generator<Eff, Said<Says[number]>, never>,
): Input<
  Payload,
  Says[number],
  [Eff] extends [never] ? never : [Eff] extends [Effect.Effect<infer _A, infer E, infer _R>] ? E : never,
  [Eff] extends [never] ? never : [Eff] extends [Effect.Effect<infer _A, infer _E, infer R>] ? R : never
> => ({
  payload: options.payload,
  says: options.says,
  description: options.description,
  handler: (payload) => Effect.gen(() => handler(payload)) as any,
});

export interface Program<Ins extends Inputs> {
  readonly name: string;
  /** Raise it when this code writes data that older code must not touch. Saved data newer than the code is refused. */
  readonly version: number;
  readonly inputs: Ins;
}

export const make = <const Ins extends Inputs>(
  name: string,
  inputs: Ins,
  options?: { readonly version?: number },
): Program<Ins> => ({ name, version: options?.version ?? 1, inputs });
