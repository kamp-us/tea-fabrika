// One small interface over all eight prototypes, so that the same program can run in each of them.
// A program here is a record of inputs without payload. A step body reads and writes named states and says numbers.
// Everything a body needs is erased to `any`: these are probes, the types are each prototype's own business.
import type { Effect, Schema } from "effect";

export type Body = Effect.Effect<unknown, any, any>;
export interface Handle<A> {
  readonly name: string;
  readonly get: Effect.Effect<A, any, any>;
  readonly set: (value: A) => Effect.Effect<unknown, any, any>;
}
/** Where bytes live. `memory` is a Map the caller keeps. `sqlite` is a file. */
export type Home = { readonly kind: "memory"; readonly bytes: Map<string, any> } | { readonly kind: "sqlite"; readonly file: string };

export interface Copy {
  /** Sends one input under an id and waits for its answer. */
  readonly send: (input: string, id: string) => Effect.Effect<unknown, any>;
}
export interface Model {
  readonly name: string;
  readonly memory: boolean;
  readonly state: <A>(name: string, schema: Schema.Codec<A, any>, initial: A) => Handle<A>;
  readonly say: (n: number) => Body;
  /** One more, in the most natural way of the model. Reads, writes one state and says one event. */
  readonly bump: Body;
  /** What `bump` has counted so far, read inside a step. */
  readonly total: Effect.Effect<number, any, any>;
  /** One life of a process called `p`: open it on `home`, use it, drop all memory. */
  readonly life: <A>(home: Home, inputs: Record<string, Body>, use: (copy: Copy) => Effect.Effect<A, any>) => Effect.Effect<A, any>;
}
