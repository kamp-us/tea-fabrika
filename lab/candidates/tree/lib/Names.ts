/**
 * A registry of names: each name has one owner at a time, and the first to claim it wins.
 *
 * It is plain saved state. A process takes one step at a time, so a claim needs no lock.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Effect, Option, Schema } from "effect"
import { State, Step } from "../kalfa/index.ts"

/**
 * A saved registry.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Names {
  /** Takes a name for an owner. It returns the owner before, and changes nothing, when somebody else has it. */
  readonly claim: (name: string, owner: string) => Effect.Effect<Option.Option<string>, never, Step.CurrentStep>
  /** Frees a name. Only its owner can: a late release leaves the next owner alone. */
  readonly release: (name: string, owner: string) => Effect.Effect<void, never, Step.CurrentStep | State.CurrentProcess>
  readonly whereis: (name: string) => Effect.Effect<Option.Option<string>, never, State.CurrentProcess>
}

/**
 * Declares a registry. Its caller names it, so one process can hold two.
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const make = (key: string): Names => {
  const owner = State.family((name: string) =>
    State.make(`${key}/${name}`, { schema: Schema.String, defaultValue: () => "" }).annotate(State.Reversible, false)
  )
  return {
    claim: (name, by) =>
      State.modify(owner(name), (now) => now === "" || now === by ? [Option.none(), by] : [Option.some(now), now]),
    release: Effect.fnUntraced(function*(name, by) {
      if ((yield* State.get(owner(name))) === by) yield* forget(owner(name))
    }),
    whereis: (name) => Effect.map(State.get(owner(name)), (now) => now === "" ? Option.none() : Option.some(now))
  }
}

/**
 * Takes a saved value out, so that the state reads its default value again.
 *
 * @stability experimental
 * @category combinators
 * @since 0.1.0
 */
export const forget = (state: State.Any): Effect.Effect<void, never, Step.CurrentStep> =>
  Step.apply([{ state: state.key }])
