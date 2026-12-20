// Adapted from the portable Program prototype. Each named argument gets
// a distinct schema, even if two fields use the same Schema.Duration.
import { Context, Effect, Layer, type Schema, type Scope } from "effect";

type Schemas = Readonly<Record<string, Schema.Top>>;
type Values<S extends Schemas> = { readonly [K in keyof S]: S[K]["Type"] };
type EventOf<Events extends Schemas> = {
  [K in keyof Events]: { readonly _tag: K } & Events[K]["Type"];
}[keyof Events];

// This brand lets TypeScript distinguish a declared argument from a bare schema.
declare const ArgumentType: unique symbol;
export interface Argument<T> extends Schema.Top {
  readonly [ArgumentType]: T;
}
type Named<A extends Schemas> = { readonly [K in keyof A]: A[K] & Argument<A[K]["Type"]> };

function nameArguments<A extends Schemas>(args: A): Named<A> {
  return Object.fromEntries(
    Object.entries(args).map(([name, schema]) => [name, schema.annotateKey({ argument: name })]),
  ) as Named<A>;
}

export function make<
  const N extends string,
  A extends Schemas,
  I extends Schemas,
  E extends Schemas,
>(name: N, parts: { args: A; inputs: I; events: E; outputs: Schemas }) {
  type Handlers = {
    readonly [K in keyof I]: (payload: I[K]["Type"]) => Effect.Effect<void, unknown>;
  };
  type Start = (
    args: Values<A>,
    publish: (event: EventOf<E>) => void,
  ) => Effect.Effect<Handlers, unknown, Scope.Scope>;
  const Start = Context.Service<Start>("prototype/" + name);
  return {
    name,
    ...parts,
    args: nameArguments(parts.args),
    Start,
    of: Start.of,
    toLayer: <R>(setup: Effect.Effect<Start, never, R>) => Layer.effect(Start, setup),
  };
}
