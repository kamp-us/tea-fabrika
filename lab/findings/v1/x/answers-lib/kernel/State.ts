/**
 * A state is one named, saved value of a process. It is made while its program is constructed, as a `Ref` is made in an
 * effect, and read and written as a `Ref` is. Its name is its whole identity: the order of the lines, a loop or a helper
 * change nothing.
 *
 * **Example** (A counter)
 *
 * ```ts
 * const count = yield* State.make("count", { schema: Schema.Int, defaultValue: () => 0 })
 *
 * const increment = State.updateAndGet(count, (n) => n + 1) // Effect<number, never, CurrentStep>
 * ```
 */
import { Context, Effect, type Schema } from "effect"
import { dual } from "effect/Function"
import { claim, Construction } from "./Construction.ts"
import { CurrentStep } from "./Step.ts"

export { library, rename, retire, within } from "./Construction.ts"

const TypeId = "~@kalfa/lab/joined/State"

/** What is said about a state where it is made. */
export interface Definition {
  readonly name: string
  readonly schema: Schema.Codec<any, any>
  readonly defaultValue: () => unknown
  readonly reversible: boolean
  readonly renamedFrom: ReadonlyArray<string>
  readonly version: number
  readonly migrations: Readonly<Record<number, Migration>>
}

/** One named, saved value of a process. */
export interface State<in out A> {
  readonly [TypeId]: { readonly _A: (_: A) => A }
  readonly name: string
  /** @internal */
  readonly definition: Definition
}
export type Any = State<any>

/** One state for each key. A key of several parts is safe: `room("a", "b/c")` is not `room("a/b", "c")`. */
export type Family<in out A> = (...key: readonly [string, ...ReadonlyArray<string>]) => State<A>

/** How a value of one version becomes a value of the next. */
export interface Migration {
  readonly from: Schema.Codec<any, any>
  readonly to: (old: any) => unknown
}

export interface Options<S extends Schema.Codec<any, any>> {
  readonly schema: S
  /** What a process reads before its first write. It is saved by the first step that reads it, and stands from then on. */
  readonly defaultValue: () => S["Type"]
  /** `false` for a value that only moves forward, such as a counter. What takes steps back leaves it alone. */
  readonly reversible?: boolean | undefined
  /** Names it was saved under before. */
  readonly renamedFrom?: ReadonlyArray<string> | undefined
  /**
   * For a saved value that means something else now. The key is the version a migration leads to, from 1. Each runs once for
   * each process, when it opens. A field that is merely new needs none: give it a decoding default.
   */
  readonly migrations?: Readonly<Record<number, Migration>> | undefined
}

/** The process whose states are being read. */
export class CurrentProcess extends Context.Service<CurrentProcess, {
  /** @internal */
  readonly read: <A>(state: State<A>) => Effect.Effect<A>
}>()("@kalfa/lab/joined/CurrentProcess") {}

const define = <S extends Schema.Codec<any, any>>(name: string, prefix: string, options: Options<S>): Definition => ({
  name,
  schema: options.schema,
  defaultValue: options.defaultValue,
  reversible: options.reversible ?? true,
  renamedFrom: (options.renamedFrom ?? []).map((old) => `${prefix}${old}`),
  migrations: options.migrations ?? {},
  version: Math.max(0, ...Object.keys(options.migrations ?? {}).map(Number))
})
const fromDefinition = <A>(name: string, definition: Definition): State<A> => ({ [TypeId]: { _A: (a) => a }, name, definition })

/** Makes a state of the program that is being constructed. */
export const make = <S extends Schema.Codec<any, any>>(name: string, options: Options<S>): Effect.Effect<State<S["Type"]>, never, Construction> =>
  claim(name, (names, full) => names.add("states", names.states, full, fromDefinition(full, define(full, full.slice(0, -name.length), options))))

/** Describes a state with no process at hand. It is a value, and no process has it before `adopt`. For another way to write programs: see `forms/`. */
export const describe = <S extends Schema.Codec<any, any>>(name: string, options: Options<S>): State<S["Type"]> => fromDefinition(name, define(name, "", options))

/** Gives a described state to the program that is being constructed. */
export const adopt = (state: Any): Effect.Effect<void, never, Construction> =>
  Construction.use(({ names }) => Effect.sync(() => void names.add("states", names.states, state.name, state)))

/** @internal */
export const memberOf = (family: string, key: ReadonlyArray<string>) => `${family}//${key.map((part) => part.replaceAll("%", "%25").replaceAll("/", "%2F")).join("/")}`

/** Makes one state for each key. The keys are not known at the start, so the family owns every name below its own. */
export const family = <S extends Schema.Codec<any, any>>(
  name: string,
  options: Options<S>
): Effect.Effect<Family<S["Type"]>, never, Construction> =>
  claim(name, (names, full) => {
    const definition = { ...define(full, full.slice(0, -name.length), options), made: new WeakSet<Any>() }
    names.add("families", names.families, full, definition)
    const states = new Map<string, State<S["Type"]>>()
    return (...key) => {
      const saved = memberOf(full, key)
      const known = states.get(saved)
      if (known !== undefined) return known
      const state = fromDefinition<S["Type"]>(saved, definition)
      definition.made.add(state)
      states.set(saved, state)
      return state
    }
  })

/** Says what the version before was, and how its value becomes the next one. */
export const migration = <S extends Schema.Codec<any, any>, B>(from: S, to: (old: S["Type"]) => B): Migration => ({ from, to })

/** Reads a state. Inside a step it sees what the step has written so far. */
export const get = <A>(self: State<A>): Effect.Effect<A, never, CurrentProcess> => CurrentProcess.use((process) => process.read(self))

/** Changes a state with a function that also gives a result. */
export const modify: {
  <A, B>(f: (value: A) => readonly [B, A]): (self: State<A>) => Effect.Effect<B, never, CurrentStep>
  <A, B>(self: State<A>, f: (value: A) => readonly [B, A]): Effect.Effect<B, never, CurrentStep>
} = dual(2, <A, B>(self: State<A>, f: (value: A) => readonly [B, A]): Effect.Effect<B, never, CurrentStep> =>
  CurrentStep.use((step) => step.modify(self, f)))

/** Sets a state. */
export const set: {
  <A>(value: A): (self: State<A>) => Effect.Effect<void, never, CurrentStep>
  <A>(self: State<A>, value: A): Effect.Effect<void, never, CurrentStep>
} = dual(2, <A>(self: State<A>, value: A) => modify(self, () => [undefined, value] as const))

/** Changes a state with a function of its value. */
export const update: {
  <A>(f: (value: A) => A): (self: State<A>) => Effect.Effect<void, never, CurrentStep>
  <A>(self: State<A>, f: (value: A) => A): Effect.Effect<void, never, CurrentStep>
} = dual(2, <A>(self: State<A>, f: (value: A) => A) => modify(self, (value) => [undefined, f(value)] as const))

/** Changes a state with a function of its value, and gives the new value. */
export const updateAndGet: {
  <A>(f: (value: A) => A): (self: State<A>) => Effect.Effect<A, never, CurrentStep>
  <A>(self: State<A>, f: (value: A) => A): Effect.Effect<A, never, CurrentStep>
} = dual(2, <A>(self: State<A>, f: (value: A) => A) =>
  modify(self, (value) => {
    const next = f(value)
    return [next, next] as const
  }))

/** Removes what is saved, so that the state is as before its first write. Nothing of it stays in a snapshot. */
export const remove = <A>(self: State<A>): Effect.Effect<void, never, CurrentStep> => CurrentStep.use((step) => step.remove(self))
