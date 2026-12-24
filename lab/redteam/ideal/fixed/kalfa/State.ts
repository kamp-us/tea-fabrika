/**
 * A state is a named, schema-carrying key. Its identity is its name, never the order of anything.
 */
import { Effect, Schema } from "effect";
import { dual } from "effect/Function";
import { type AnyState, Reads, Writes } from "./Step.ts";

export interface State<in out A> extends AnyState {
  readonly schema: Schema.Codec<A, any>;
  readonly initial: A;
}
export type Any = AnyState;

/**
 * Declares a state. `name` is what it is saved under: change the name and you have a new, empty state, unless
 * `renamedFrom` lists the old names to read from.
 */
export const make = <A, I>(
  name: string,
  options: { readonly schema: Schema.Codec<A, I>; readonly initial: NoInfer<A>; readonly renamedFrom?: ReadonlyArray<string>; readonly forwardOnly?: boolean },
): State<A> => ({
  name,
  schema: options.schema,
  initial: options.initial,
  renamedFrom: options.renamedFrom ?? [],
  forwardOnly: options.forwardOnly ?? false,
});

/** One state per key, for a state made in a loop: `told("src/a.ts")` is saved under `told/src/a.ts`. */
export const family = <A, I>(
  prefix: string,
  options: { readonly schema: Schema.Codec<A, I>; readonly initial: NoInfer<A> },
): ((key: string) => State<A>) => {
  const made = new Map<string, State<A>>();
  return (key) => {
    let state = made.get(key);
    if (state === undefined) made.set(key, (state = make(`${prefix}/${key}`, options)));
    return state;
  };
};

export const get = <A>(self: State<A>): Effect.Effect<A, never, Reads> =>
  Effect.flatMap(Reads, (reads) => reads.get(self)) as Effect.Effect<A, never, Reads>;

export const set: {
  <A>(value: A): (self: State<A>) => Effect.Effect<void, never, Writes>;
  <A>(self: State<A>, value: A): Effect.Effect<void, never, Writes>;
} = dual(2, <A>(self: State<A>, value: A) => Effect.flatMap(Writes, (writes) => writes.set(self, value)));

export const modify: {
  <A, B>(f: (value: A) => readonly [B, A]): (self: State<A>) => Effect.Effect<B, never, Reads | Writes>;
  <A, B>(self: State<A>, f: (value: A) => readonly [B, A]): Effect.Effect<B, never, Reads | Writes>;
} = dual(2, <A, B>(self: State<A>, f: (value: A) => readonly [B, A]) =>
  Effect.flatMap(get(self), (value) => {
    const [result, next] = f(value);
    return Effect.as(set(self, next), result);
  }));

export const update: {
  <A>(f: (value: A) => A): (self: State<A>) => Effect.Effect<void, never, Reads | Writes>;
  <A>(self: State<A>, f: (value: A) => A): Effect.Effect<void, never, Reads | Writes>;
} = dual(2, <A>(self: State<A>, f: (value: A) => A) => modify(self, (value) => [undefined, f(value)] as const));
