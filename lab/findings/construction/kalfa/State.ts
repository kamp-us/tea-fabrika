/**
 * A state is made while its program is constructed, as a `Ref` is made in an effect: `const notes = yield* State.make(...)`.
 * That one line gives its name, its schema and its first value. The handle it returns is the only way to the value, so
 * the kernel knows every name before the first step, and nobody writes a name twice.
 *
 * Reading and writing are the ledger candidate's own.
 */
import { Context, Effect, Schema } from "effect"
import * as Base from "../../../candidates/ledger/kalfa/State.ts"
import { Self } from "../../../candidates/ledger/kalfa/Step.ts"
import { claiming } from "./Names.ts"

export { CurrentProcess, get, modify, Reversible, set, update, updateAndGet, type State } from "../../../candidates/ledger/kalfa/State.ts"

/** A schema that says with `Schema.withConstructorDefault` what a fresh process starts with. One without does not compile here. */
type Fresh = Schema.Codec<any, any> & { readonly "~type.constructor.default": "with-default" }

export interface Options {
  /** `false` for a value that only moves forward, such as a counter: undo leaves it alone. */
  readonly reversible?: boolean | undefined
  /** Names it was saved under before. */
  readonly renamedFrom?: ReadonlyArray<string> | undefined
}

const annotationsOf = ({ reversible = true }: Options) => Context.make(Base.Reversible, reversible) as Context.Context<never>
/** Only a constructor default is asked for. A decoding default says nothing about a fresh process. */
const freshOf = (schema: Fresh) => () => (Schema.Struct({ value: schema }).make({} as never) as { value: any }).value
const build = <S extends Fresh>(name: string, schema: S, options: Options): Base.State<S["Type"]> =>
  Base.make(name, { schema: schema as Schema.Codec<any, any>, defaultValue: freshOf(schema), renamedFrom: options.renamedFrom ?? [] })
    .annotate(Base.Reversible, options.reversible ?? true)

/** Makes a state of the process whose program is being constructed. */
export const make = <S extends Fresh>(name: string, schema: S, options: Options = {}): Effect.Effect<Base.State<S["Type"]>, never, Self> =>
  Self.use(() =>
    claiming((names) => {
      const state = build(name, schema, options)
      names.claim(state)
      return state
    }))

/** Makes one state for each key, saved as `<name>/<key>`. The keys are not known up front, so the family owns every name below its own. */
export const family = <S extends Fresh>(name: string, schema: S, options: Omit<Options, "renamedFrom"> = {}): Effect.Effect<(key: string) => Base.State<S["Type"]>, never, Self> =>
  Self.use(() =>
    claiming((names) => {
      const { made } = names.claimFamily(`${name}/`, schema, annotationsOf(options))
      const states = new Map<string, Base.State<S["Type"]>>()
      return (key) => {
        const known = states.get(key)
        if (known !== undefined) return known
        const state = build(`${name}/${key}`, schema, options)
        made.add(state)
        states.set(key, state)
        return state
      }
    }))

/** Says that a saved name is no longer used on purpose. Its value stays where it is and nobody reads it. */
export const retire = (name: string): Effect.Effect<void, never, Self> => Self.use(() => claiming((names) => names.retire(name)))
