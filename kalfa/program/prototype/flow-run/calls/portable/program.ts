// Throwaway. Only the effect of starting an implementation depends on the host.
import { Context, Effect, Layer, type Schema, type Scope } from "effect";

type Schemas = Readonly<Record<string, Schema.Top>>;
type Values<S extends Schemas> = { readonly [K in keyof S]: S[K]["Type"] };
type EventOf<Events extends Schemas> = {
  [K in keyof Events]: { readonly _tag: K } & Events[K]["Type"];
}[keyof Events];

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
    Start,
    of: Start.of,
    toLayer: <R>(setup: Effect.Effect<Start, never, R>) => Layer.effect(Start, setup),
  };
}
