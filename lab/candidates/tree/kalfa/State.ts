/**
 * A state is one named, saved value of a process.
 *
 * A `State` is a key, as a `Context.Reference` is: declaring one makes nothing, and each process has a value of its
 * own under it. It is read and written as a `Ref` is, with `get`, `set`, `update` and `modify`. Its key is its whole
 * identity, so the order of declarations, a branch or a loop change nothing.
 *
 * **Example** (A counter)
 *
 * ```ts
 * const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 })
 *
 * const increment = State.updateAndGet(count, (n) => n + 1)
 * // Effect<number, never, CurrentStep>
 * ```
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Context, Effect, type Schema } from "effect"
import { dual } from "effect/Function"
import { CurrentStep } from "./Step.ts"

const TypeId = "~@kalfa/program/State"

/**
 * One named, saved value of a process.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface State<in out A> {
  readonly [TypeId]: { readonly _A: (_: A) => A }
  readonly key: string
  readonly schema: Schema.Codec<A, any>
  readonly defaultValue: () => A
  readonly renamedFrom: ReadonlyArray<string>
  readonly annotations: Context.Context<never>
  /** Says a fact about this state to the libraries that look for it, such as {@link Reversible}. */
  annotate<I, S>(key: Context.Key<I, S>, value: S): State<A>
}

/**
 * Any state, whatever it holds.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export type Any = State<any>

/**
 * The process whose states are being read. Code that reads a state requires it.
 *
 * **Details**
 *
 * A handler has it, and so has an effect given to a process's `query`. A query has no `CurrentStep`, so read-only code
 * that writes does not compile.
 *
 * @stability experimental
 * @category services
 * @since 0.1.0
 * @effect-leakable-service
 */
export class CurrentProcess extends Context.Service<CurrentProcess, {
  readonly id: string
  /** @internal */
  readonly read: <A>(state: State<A>) => Effect.Effect<A>
}>()("@kalfa/program/State/CurrentProcess") {}

/**
 * Whether it makes sense to put an old value of this state back. The default is `true`.
 *
 * **When to use**
 *
 * Use `false` for a value that only moves forward: a counter that hands out ids, the time of a next run, a record of
 * what happened. A library that takes steps back, such as undo, leaves these states alone.
 *
 * **Example** (A counter that is never turned back)
 *
 * ```ts
 * const next = State.make("next", { schema: Schema.Int, defaultValue: () => 1 }).annotate(State.Reversible, false)
 * ```
 *
 * @stability experimental
 * @category annotations
 * @since 0.1.0
 */
export const Reversible = Context.Reference<boolean>("@kalfa/program/State/Reversible", { defaultValue: () => true })

/**
 * Declares a state.
 *
 * **Details**
 *
 * - `key` is the name the value is saved under. A library takes its key, or a prefix of it, from its caller, so that
 *   it can be used twice.
 * - `defaultValue` is what a process reads before its first write. It is not saved.
 * - `renamedFrom` lists keys this state had before. A value under one of them is read until the first write.
 *
 * **Gotchas**
 *
 * A new key is a new, empty state. Nothing can tell a renamed state from a new one unless `renamedFrom` says so.
 * Declare each state once: two declarations of one key in one process are a defect at the second one's first use.
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const make = <S extends Schema.Codec<any, any>>(
  key: string,
  options: {
    readonly schema: S
    readonly defaultValue: () => S["Type"]
    readonly renamedFrom?: ReadonlyArray<string> | undefined
  }
): State<S["Type"]> => fromParts({ key, renamedFrom: [], ...options, annotations: Context.empty() } as never)

const fromParts = <A>(parts: Omit<State<A>, "annotate" | typeof TypeId>): State<A> => ({
  [TypeId]: { _A: (a: A) => a },
  ...parts,
  annotate(key, value) {
    return fromParts({ ...parts, annotations: Context.add(parts.annotations, key, value) as never })
  }
})

/**
 * Creates one state for each argument, and gives the same state back for the same argument.
 *
 * **Example** (One state for each path)
 *
 * ```ts
 * const told = State.family((path: string) =>
 *   State.make(`told/${path}`, { schema: Schema.String, defaultValue: () => "" })
 * )
 *
 * const before = State.get(told("src/a.ts"))
 * ```
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const family = <Arg extends string | number, A>(f: (arg: Arg) => State<A>): (arg: Arg) => State<A> => {
  const states = new Map<Arg, State<A>>()
  return (arg) => {
    const found = states.get(arg)
    if (found !== undefined) return found
    const state = f(arg)
    states.set(arg, state)
    return state
  }
}

/**
 * Reads a state. Inside a step it sees what the step has written so far.
 *
 * @stability experimental
 * @category getters
 * @since 0.1.0
 */
export const get = <A>(self: State<A>): Effect.Effect<A, never, CurrentProcess> =>
  CurrentProcess.use((process) => process.read(self))

/**
 * Changes a state with a function that also computes a result, and returns the result.
 *
 * @stability experimental
 * @category mutations
 * @since 0.1.0
 */
export const modify: {
  <A, B>(f: (value: A) => readonly [B, A]): (self: State<A>) => Effect.Effect<B, never, CurrentStep>
  <A, B>(self: State<A>, f: (value: A) => readonly [B, A]): Effect.Effect<B, never, CurrentStep>
} = dual(
  2,
  <A, B>(self: State<A>, f: (value: A) => readonly [B, A]): Effect.Effect<B, never, CurrentStep> =>
    CurrentStep.use((step) => step.modify(self, f))
)

/**
 * Sets a state.
 *
 * @stability experimental
 * @category mutations
 * @since 0.1.0
 */
export const set: {
  <A>(value: A): (self: State<A>) => Effect.Effect<void, never, CurrentStep>
  <A>(self: State<A>, value: A): Effect.Effect<void, never, CurrentStep>
} = dual(2, <A>(self: State<A>, value: A) => modify(self, () => [undefined, value] as const))

/**
 * Changes a state with a function of its value.
 *
 * @stability experimental
 * @category mutations
 * @since 0.1.0
 */
export const update: {
  <A>(f: (value: A) => A): (self: State<A>) => Effect.Effect<void, never, CurrentStep>
  <A>(self: State<A>, f: (value: A) => A): Effect.Effect<void, never, CurrentStep>
} = dual(2, <A>(self: State<A>, f: (value: A) => A) => modify(self, (value) => [undefined, f(value)] as const))

/**
 * Changes a state with a function of its value, and returns the new value.
 *
 * @stability experimental
 * @category mutations
 * @since 0.1.0
 */
export const updateAndGet: {
  <A>(f: (value: A) => A): (self: State<A>) => Effect.Effect<A, never, CurrentStep>
  <A>(self: State<A>, f: (value: A) => A): Effect.Effect<A, never, CurrentStep>
} = dual(2, <A>(self: State<A>, f: (value: A) => A) =>
  modify(self, (value) => {
    const next = f(value)
    return [next, next] as const
  }))
