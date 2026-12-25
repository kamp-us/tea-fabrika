/**
 * A state is made through the program that owns it: `const notes = State.make(Notes, "notes", ...)`, beside the program.
 * That one line gives its owner, its name, its schema and its first value, so the kernel knows every name of a program
 * before the first step, and nobody writes a name twice.
 */
import { Context, Effect, Schema } from "effect"
import * as Base from "./StateBase.ts"
import type { Names } from "./Names.ts"

export { CurrentProcess, get, modify, Reversible, set, update, updateAndGet, type State } from "./StateBase.ts"

/** A schema that says with `Schema.withConstructorDefault` what a fresh process starts with. One without does not compile here. */
type Fresh = Schema.Codec<any, any> & { readonly "~type.constructor.default": "with-default" }
/** The program value that is started. */
type Owner = { readonly name: string }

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

const owned = new WeakMap<object, Array<(names: Names) => void>>()
const own = (owner: Owner, claim: (names: Names) => void) => void owned.set(owner, [...(owned.get(owner) ?? []), claim])

/** Declares a state of `owner`. */
export const make = <S extends Fresh>(owner: Owner, name: string, schema: S, options: Options = {}): Base.State<S["Type"]> => {
  const state = build(name, schema, options)
  own(owner, (names) => names.claim(state))
  return state
}

/** Declares one state for each key, saved as `<name>/<key>`. The keys are not known up front, so the family owns every name below its own. */
export const family = <S extends Fresh>(owner: Owner, name: string, schema: S, options: Omit<Options, "renamedFrom"> = {}): (key: string) => Base.State<S["Type"]> => {
  const states = new Map<string, Base.State<S["Type"]>>()
  own(owner, (names) => names.claimFamily(`${name}/`, schema, annotationsOf(options), states))
  return (key) => {
    const known = states.get(key)
    if (known !== undefined) return known
    const state = build(`${name}/${key}`, schema, options)
    states.set(key, state)
    return state
  }
}

/** Says that a saved name is no longer used on purpose. Its value stays where it is and nobody reads it. */
export const retire = (owner: Owner, name: string): void => own(owner, (names) => names.retire(name))

/** @internal Gives a process every name its program owns. */
export const claimAll = (owner: Owner, names: Names): void => (owned.get(owner) ?? []).forEach((claim) => claim(names))
