/**
 * The names one process owns. They come from the states made while its program is constructed, and from nowhere else.
 * When construction is over the set is closed, and `check` holds it against what is saved, before anything is written.
 */
import { Context, Effect, Exit, Schema } from "effect"
import * as Patch from "../../../candidates/ledger/kalfa/Patch.ts"
import * as Base from "../../../candidates/ledger/kalfa/State.ts"

type Json = Schema.Json
type Saved = ReadonlyMap<string, Json>
/** Old name to new name, for good. It is on record, so that a history that holds an old name can be read. */
export type Renamed = Readonly<Record<string, string>>

/** What an open will write, or why there is none. */
export type Checked =
  | { readonly problems: ReadonlyArray<string> }
  | { readonly problems: undefined; readonly renamed: Renamed; readonly born: ReadonlyArray<{ readonly state: string; readonly patch: Patch.Patch }> }

/** Saved data with a field this code does not know is refused, so that old code never drops what newer code wrote. */
export const strict = { onExcessProperty: "error" } as const

export class Names {
  readonly states = new Map<string, Base.Any>()
  readonly families = new Map<string, { readonly schema: Schema.Codec<any, any>; readonly made: WeakSet<Base.Any>; readonly annotations: Context.Context<never> }>()
  readonly retired = new Set<string>()
  /** What can be read from outside, by name: read-only work on the states as the last step left them. */
  readonly outputs = new Map<string, Effect.Effect<Json, never, Base.CurrentProcess>>()
  readonly #clashes: Array<string> = []
  #closed = false

  #open(name: string): void {
    if (this.#closed) throw new Error(`"${name}" was made after its program was constructed: make it there`)
  }
  claim(state: Base.Any): void {
    this.#open(state.key)
    if (this.states.has(state.key)) this.#clashes.push(`two states are named "${state.key}"`)
    this.states.set(state.key, state)
  }
  claimFamily(prefix: string, schema: Schema.Codec<any, any>, annotations: Context.Context<never>) {
    this.#open(prefix)
    if (this.families.has(prefix)) this.#clashes.push(`two families are named "${prefix}"`)
    const family = { schema, made: new WeakSet<Base.Any>(), annotations }
    this.families.set(prefix, family)
    return family
  }
  retire(name: string): void {
    this.#open(name)
    this.retired.add(name)
  }

  /** Whether this very value was made here. A look-alike with the same name was not. */
  owns(state: Base.Any): boolean {
    return this.states.get(state.key) === state || this.#familyOf(state.key)?.made.has(state) === true
  }
  knows(name: string): boolean {
    return this.states.has(name) || this.#familyOf(name) !== undefined
  }
  annotationsOf(name: string): Context.Context<never> {
    return this.states.get(name)?.annotations ?? this.#familyOf(name)?.annotations ?? Context.empty()
  }
  #familyOf(name: string) {
    for (const [prefix, family] of this.families) if (name.startsWith(prefix)) return family
    return undefined
  }

  /** Closes the set, and holds it against what is saved. It writes nothing. */
  check(saved: Saved, before: Renamed): Checked {
    this.#closed = true
    const problems = [...this.#clashes]
    const renamed: Record<string, string> = { ...before }
    for (const [prefix] of this.families) {
      for (const other of [...this.states.keys(), ...this.families.keys()]) {
        if (other !== prefix && other.startsWith(prefix)) problems.push(`"${other}" is inside the family "${prefix}"`)
      }
    }
    for (const { key, renamedFrom } of this.states.values()) {
      for (const old of renamedFrom) {
        const now = renamed[old]
        if (now !== undefined && now !== key && this.knows(now)) problems.push(`"${old}" is an old name of both "${renamed[old]}" and "${key}"`)
        for (const [older, now] of Object.entries(renamed)) if (now === old) renamed[older] = key
        renamed[old] = key
      }
    }
    for (const [old, now] of Object.entries(renamed)) {
      if (this.knows(old)) problems.push(`"${old}" is an old name of "${now}", so no other state can have it`)
    }
    const nowOf = (name: string) => (Object.hasOwn(renamed, name) ? renamed[name]! : name)
    const present = new Set<string>()
    for (const [name, value] of saved) {
      const now = nowOf(name)
      if (present.has(now)) problems.push(`"${name}" and another saved state are both "${now}" now`)
      present.add(now)
      if (this.retired.has(name)) {
        if (this.knows(name)) problems.push(`"${name}" is retired and made`)
        continue
      }
      const schema = this.states.get(now)?.schema ?? this.#familyOf(now)?.schema
      if (schema === undefined) {
        const older = Object.keys(renamed).filter((old) => renamed[old] === now)
        problems.push(`no state is named "${name}", and one is saved${older.length > 0 ? ` (its old names: ${older.join(", ")})` : ""}`)
        continue
      }
      const read = Schema.decodeUnknownExit(Schema.toCodecJson(schema) as Schema.Codec<any, any>)(value, strict)
      if (Exit.isFailure(read)) problems.push(`the saved value of "${name}" does not fit its schema: ${String(read.cause)}`)
    }
    if (problems.length > 0) return { problems }
    const born = [...this.states.values()].filter(({ key }) => !present.has(key)).map((state) => ({
      state: state.key,
      patch: { set: Schema.encodeSync(Schema.toCodecJson(state.schema) as Schema.Codec<any, any>)(state.defaultValue()) as Json }
    }))
    // An old name this process never used is no fact about it.
    const kept = Object.entries(renamed).filter(([old]) => saved.has(old) || Object.hasOwn(before, old))
    return { problems: undefined, renamed: Object.fromEntries(kept), born }
  }
}

/** @internal Where a step puts its answer. The answer is kept with the step, or not at all. */
export const Reply = Context.Reference<((reply: Json) => Effect.Effect<void>) | undefined>("@kalfa/lab/construction/Reply", { defaultValue: () => undefined })

/** @internal The set that the construction going on now fills. */
export const Current = Context.Reference<Names | undefined>("@kalfa/lab/construction/Names", { defaultValue: () => undefined })

/** @internal */
export const claiming = <A>(f: (names: Names) => A): Effect.Effect<A> =>
  Effect.flatMap(Current, (names) =>
    names === undefined
      ? Effect.die(new Error("a state is made while a program is constructed, and nowhere else"))
      : Effect.sync(() => f(names)))
