/**
 * What a program makes while it is constructed: states, commands, views, and libraries, which make the same things. The set
 * is closed when construction is over, so the kernel knows every name before the first step, and nobody writes a list.
 *
 * Construction makes things and does nothing. It runs at once, it cannot wait, and it cannot ask the host: what a command
 * needs from the host is said in the type `Outside`, which only a command can give and only the kernel can take.
 */
import { Context, Effect, Exit, Schema } from "effect"
import type * as Command from "./Command.ts"
import * as Patch from "./Patch.ts"
import type * as State from "./State.ts"
import type * as Step from "./Step.ts"

type Json = Schema.Json
type Codec = Schema.Codec<any, any>
type Changes = ReadonlyArray<{ readonly state: string; readonly patch: Patch.Patch }>

/** The program that is being constructed. Code that makes a state or a command requires it. */
export class Construction extends Context.Service<Construction, {
  /** @internal */
  readonly names: Names
  /** @internal */
  readonly prefix: string
}>()("@kalfa/lab/joined/Construction") {}

/** What a command's `run` needs from the host. It is a requirement of the program's layer, and out of reach of every step. */
export interface Outside<out R> {
  readonly "~kalfa/Outside": R
}

/** Runs a part of a construction with a prefix before every name it makes, so that one library can be used twice in private. */
export const within = <A, E, R>(prefix: string, self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | Construction> =>
  Construction.use((now) => Effect.provideService(self, Construction, { ...now, prefix: `${now.prefix}${prefix}/` })) as never

/** Says that a saved name, a family or a command is no longer used, on purpose. A value stays where it is. A waiting request is dropped. */
export const retire = (name: string): Effect.Effect<void, never, Construction> => claim(name, (names, name) => names.retired.add(name))

/** @internal */
export const claim = <A>(name: string, f: (names: Names, name: string) => A): Effect.Effect<A, never, Construction> =>
  Construction.useSync(({ names, prefix }) => {
    if (names.closed) throw new Error(`"${name}" was made after its program was constructed: make it there`)
    if (/^[~/]|\/\/|\/$/.test(name)) throw new Error(`"${name}" cannot be a name: ~ and // are the kernel's`)
    return f(names, `${prefix}${name}`)
  })

/** @internal The kernel's own states: one for each request that is not answered yet. */
export const requests = "~request/"
/** @internal A request, as it is saved. `stuck` says why it waits for a person. */
export const Asked = Schema.Struct({
  command: Schema.String,
  payload: Schema.Json,
  /** The place of the message that led to it. A request of the process's own work has none. */
  root: Schema.optionalKey(Schema.Int),
  stuck: Schema.optionalKey(Schema.String),
  answer: Schema.optionalKey(Schema.Json),
  tries: Schema.optionalKey(Schema.Int)
})
export type Asked = typeof Asked.Type
/** @internal */
export const isAsked = Schema.is(Asked)
/** @internal The answer of the outside world. */
export const Answer = Schema.Union([Schema.Struct({ success: Schema.Json }), Schema.Struct({ failure: Schema.Json }), Schema.Struct({ died: Schema.String })])
export type Answer = typeof Answer.Type
export const isAnswer = Schema.is(Answer)

/** Data with a field that this code does not know is refused, so that old code never drops what newer code wrote. */
export const strict = { onExcessProperty: "error" } as const
export const codec = (schema: Schema.Top) => Schema.toCodecJson(schema) as unknown as Codec
/**
 * @internal The saved form of a value. Strictly first: of a union, the member that knows every field is the one that is meant,
 * where the first that fits would drop one.
 */
export const toSaved = (schema: Schema.Top, value: unknown): Json => {
  const exact = Schema.encodeUnknownExit(codec(schema))(value, strict)
  return Exit.isSuccess(exact) ? exact.value : Schema.encodeUnknownSync(codec(schema))(value)
}
/** @internal Why a saved value does not fit, or nothing. */
export const misfit = (schema: Schema.Top, value: Json): string | undefined => {
  const exit = Schema.decodeUnknownExit(codec(schema))(value, strict)
  return Exit.isFailure(exit) ? String(exit.cause).replace(/\s+/g, " ").slice(0, 300) : undefined
}

/** @internal What is saved about the names themselves. */
export interface Known {
  /** Every old name of a state, and its name now. A library's history may hold an old one. */
  readonly renamed: Readonly<Record<string, string>>
  /** The version each state was saved in last. 0 is not written. */
  readonly versions: Readonly<Record<string, number>>
}

/** @internal The name of a family's member is the family's, two strokes and the key. */
const familyIn = (name: string): string | undefined => {
  const end = name.indexOf("//")
  return end < 0 ? undefined : name.slice(0, end)
}
/** @internal The name that a saved state, or a member of a family, has now. */
export const nowOf = (renamed: Known["renamed"], name: string): string => {
  const base = familyIn(name) ?? name
  return Object.hasOwn(renamed, base) ? `${renamed[base]!}${name.slice(base.length)}` : name
}

/** @internal */
export class Names {
  readonly states = new Map<string, State.Any>()
  readonly families = new Map<string, State.Definition & { readonly made: WeakSet<State.Any> }>()
  readonly commands = new Map<string, Command.Any>()
  readonly watchers = new Map<string, Step.Watcher>()
  readonly views = new Map<string, Effect.Effect<unknown, never, any>>()
  readonly retired = new Set<string>()
  readonly clashes: Array<string> = []
  closed = false

  add<A>(kind: string, map: Map<string, A>, name: string, value: A): A {
    if (map.has(name)) this.clashes.push(`two ${kind} are named "${name}"`)
    map.set(name, value)
    return value
  }
  /** Whether this very value was made here. A look-alike with the same name was not. */
  owns(state: State.Any): boolean {
    return this.states.get(state.name) === state || this.familyOf(state.name)?.made.has(state) === true
  }
  familyOf(name: string) {
    const family = familyIn(name)
    return family === undefined ? undefined : this.families.get(family)
  }
  of(name: string): State.Definition | undefined {
    return this.states.get(name)?.definition ?? this.familyOf(name)
  }
  command(name: string): Command.Any | undefined {
    return this.commands.get(name) ?? [...this.commands.values()].find(({ renamedFrom }) => renamedFrom.includes(name))
  }

  /** Why an answer cannot be taken by this code, or nothing. */
  unanswerable(command: Command.Any, answer: Answer): string | undefined {
    if ("died" in answer) return undefined
    return "success" in answer ? misfit(command.success, answer.success) : misfit(command.error, answer.failure)
  }

  /** Holds the names against what is saved, and says what an open has to write. It writes nothing. */
  check(saved: ReadonlyMap<string, Json>, known: Known): { readonly problems: ReadonlyArray<string>; readonly changes: Changes; readonly known: Known } {
    // Which of two is held against the data would depend on the order they were made in. So nothing is, until one has another name.
    if (this.clashes.length > 0) return { problems: [...new Set(this.clashes)], changes: [], known }
    const problems: Array<string> = []
    for (const name of this.states.keys()) if (this.families.has(name)) problems.push(`a state and a family are named "${name}"`)

    const definitions = [...[...this.states.values()].map(({ definition }) => definition), ...this.families.values()]
    const renamed: Record<string, string> = { ...known.renamed }
    const taken = new Map<string, string>()
    for (const { name, renamedFrom } of definitions) {
      for (const old of renamedFrom) {
        if (this.states.has(old) || this.families.has(old)) problems.push(`"${old}" is an old name of "${name}", and a state has it`)
        if (taken.has(old)) problems.push(`"${old}" is an old name of both "${taken.get(old)}" and "${name}"`)
        taken.set(old, name)
        for (const [older, now] of Object.entries(renamed)) if (now === old) renamed[older] = name
        renamed[old] = name
      }
    }
    for (const { name } of definitions) {
      // A state that got its first name back has it: that name is no longer an old one.
      if (renamed[name] === name) delete renamed[name]
      else if (Object.hasOwn(renamed, name)) problems.push(`"${name}" is an old name of "${renamed[name]}", so no other state can have it`)
    }

    const changes: Array<Changes[number]> = []
    const homes = new Map<string, string>()
    const used = new Set(Object.keys(known.renamed))
    for (const [name, value] of saved) {
      if (name.startsWith(requests)) {
        this.#checkRequest(name, value as Asked, problems, changes)
        continue
      }
      const base = familyIn(name) ?? name
      used.add(base)
      const now = nowOf(renamed, name)
      if (homes.has(now)) problems.push(`"${name}" and "${homes.get(now)}" are both saved, and both "${now}" now`)
      homes.set(now, name)
      if (this.retired.has(base)) {
        if (this.of(name) !== undefined) problems.push(`"${name}" is retired and made`)
        continue
      }
      const definition = this.of(now)
      if (definition === undefined) {
        const olds = Object.keys(renamed).filter((old) => renamed[old] === (familyIn(now) ?? now))
        problems.push(`no state is named "${name}", and one is saved${olds.length > 0 ? ` (its old names: ${olds.join(", ")})` : ""}. Renamed? Say renamedFrom. Gone on purpose? State.retire("${base}")`)
        continue
      }
      if (now !== name) changes.push({ state: name, patch: { unset: true } })
      const at = known.versions[base] ?? 0
      const moved = migrate(definition, at, value)
      if (typeof moved === "string") problems.push(`the saved value of "${name}" ${moved}`)
      else if (now !== name || at !== definition.version) changes.push({ state: now, patch: { set: moved.value } })
    }
    const versions: Record<string, number> = {}
    for (const [name, version] of Object.entries(known.versions)) if (!Object.hasOwn(renamed, name)) versions[name] = version
    for (const { name, version } of definitions) {
      if (version > 0) versions[name] = version
      else delete versions[name]
    }
    // An old name that this process never used is no fact about it.
    return { problems, changes, known: { renamed: Object.fromEntries(Object.entries(renamed).filter(([old]) => used.has(old))), versions } }
  }

  #checkRequest(name: string, asked: Asked, problems: Array<string>, changes: Array<Changes[number]>): void {
    if (this.retired.has(asked.command)) return void changes.push({ state: name, patch: { unset: true } })
    const command = this.command(asked.command)
    if (command === undefined) return void problems.push(`no command is named "${asked.command}", and a request waits for it. Renamed? Say renamedFrom. Gone on purpose? State.retire("${asked.command}")`)
    const why = misfit(command.payload, asked.payload)
    if (why !== undefined) problems.push(`a waiting request of "${asked.command}" does not fit: ${why}`)
    const late = asked.answer === undefined ? undefined : this.unanswerable(command, asked.answer as Answer)
    if (late !== undefined) problems.push(`a saved answer of "${asked.command}" does not fit: ${late}`)
    if (command.name !== asked.command) changes.push({ state: name, patch: { set: { ...asked, command: command.name } } })
  }
}

/** A saved value of version `at`, as the newest version has it. Or why there is none. */
const migrate = (definition: State.Definition, at: number, value: Json): string | { readonly value: Json } => {
  const { migrations, schema, version } = definition
  if (at > version) return `is of version ${at}, and this code knows ${version}`
  if (at === version) {
    const why = misfit(schema, value)
    return why === undefined ? { value } : `does not fit its schema: ${why}`
  }
  const first = migrations[at + 1]
  if (first === undefined) return `is of version ${at}, and this code has no migration to ${at + 1}`
  const why = misfit(first.from, value)
  if (why !== undefined) return `does not fit the schema that version ${at} had: ${why}`
  try {
    let now: unknown = Schema.decodeUnknownSync(codec(first.from))(value, strict)
    for (let next = at + 1; next <= version; next++) {
      const migration = migrations[next]
      if (migration === undefined) return `is of version ${at}, and this code has no migration to ${next}`
      now = migration.to(now)
    }
    return { value: toSaved(schema, now) }
  } catch (error) {
    return `could not be moved to version ${version}: ${String(error).slice(0, 300)}`
  }
}
