/**
 * Rendering C of Notes. SKETCH: the `declare` block at the top is an API that does not exist. Only the types are
 * checked. Nothing here runs.
 *
 * The idea: model state on upstream's `Atom`. A state is a value with a stable `key`, a `schema` and a
 * `defaultValue`, the three options `Atom.kvs` takes. A handler gets a context, `get`, and reads with `get(state)`
 * and writes with `get.set(state, value)`, as an Atom's read function and `runtime.fn` do. Derived values are
 * read-only by the type of their context, as `Atom.readable` is. No state is yieldable and no state is a
 * requirement.
 */
import { Effect, type Layer, Schema } from "effect"

// ---------------------------------------------------------------------------------------------------------------
// The API that would have to exist.
// ---------------------------------------------------------------------------------------------------------------

interface Readable<A> { readonly Type: A }
interface State<A> extends Readable<A> {
  readonly key: string
  readonly schema: Schema.Codec<A, unknown>
}
/** What a derived value gets: reads only. As `Atom.AtomContext`. */
interface ReadContext { <A>(state: Readable<A>): A }
/** What a step gets: reads, writes and events. As `Atom.FnContext`. */
interface StepContext<Events extends Record<string, Schema.Top>> extends ReadContext {
  set<A>(state: State<A>, value: A): void
  update<A>(state: State<A>, f: (value: A) => A): void
  emit<K extends keyof Events>(name: K, payload: Events[K]["Type"]): void
}
declare const State: {
  make<S extends Schema.Top>(options: {
    readonly key: string
    readonly schema: S
    readonly defaultValue: () => S["Type"]
  }): State<S["Type"]>
  readable<A>(read: (get: ReadContext) => A): Readable<A>
}
interface Program<Name extends string> { readonly name: Name; readonly layer: Layer.Layer<never> }
declare const Program: {
  make<const Name extends string, const Events extends Record<string, Schema.Top>>(
    name: Name,
    options: { readonly events: Events }
  ): {
    readonly name: Name
    /** One input: its payload schema and its step. As `runtime.fn((arg, get) => effect)`. */
    fn<P extends Schema.Top, E, R>(
      payload: P,
      step: (payload: P["Type"], get: StepContext<Events>) => Effect.Effect<void, E, R> | void
    ): { readonly payload: P }
    toLayer(inputs: Record<string, { readonly payload: Schema.Top }>): Layer.Layer<never>
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------------------------------------------

const Note = Schema.Struct({ id: Schema.Int, text: Schema.NonEmptyString, archived: Schema.Boolean })

const notes = State.make({ key: "notes", schema: Schema.Array(Note), defaultValue: () => [] })
const active = State.readable((get) => get(notes).filter((note) => !note.archived))

const Notes = Program.make("notes", {
  events: {
    saved: Note,
    found: Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }),
    archived: Note,
    missing: Schema.Struct({ id: Schema.Int })
  }
})

export const NotesLayer = Notes.toLayer({
  save: Notes.fn(Schema.Struct({ text: Schema.NonEmptyString }), ({ text }, get) => {
    const note = { id: get(notes).length + 1, text, archived: false }
    get.update(notes, (before) => [...before, note])
    get.emit("saved", note)
  }),
  find: Notes.fn(Schema.Struct({ text: Schema.String }), ({ text }, get) => {
    const held = get(active).filter((note) => note.text.toLowerCase().includes(text.toLowerCase()))
    get.emit("found", { text, notes: held })
  }),
  archive: Notes.fn(Schema.Struct({ id: Schema.Int }), ({ id }, get) => {
    const note = get(active).find((each) => each.id === id)
    if (note === undefined) return get.emit("missing", { id })
    const archived = { ...note, archived: true }
    get.update(notes, (before) => before.map((each) => (each.id === id ? archived : each)))
    get.emit("archived", archived)
  })
})

// What the types hold:
State.readable((get) => {
  // @ts-expect-error a derived value has no `set`
  get.set(notes, [])
  return 0
})
// What they do not hold: two libraries that both pick `key: "notes"` compile, and nothing in a type says which
// states a program touches. Both are found when the program runs, or never.
