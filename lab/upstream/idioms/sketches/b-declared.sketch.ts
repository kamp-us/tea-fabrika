/**
 * Rendering B of Notes. SKETCH: the `declare` block at the top is an API that does not exist. Only the types are
 * checked (`npx tsc --noEmit -p upstream/idioms`). Nothing here runs.
 *
 * The idea: Kalfa keeps its own run (one message is one saved step, events go out with the step), and takes the
 * whole declaration shape from upstream. An input is an `Rpc`. An event is an `Rpc` with only a payload. A program
 * is a named pair of groups, as an `Entity` is a named `RpcGroup`. Handlers come later as a layer. A state is a
 * keyed class, as a `Context.Reference` is, and is read and written with free functions, as a `Ref` is.
 */
import { Context, Effect, type Layer, Schema } from "effect"
import { Rpc } from "effect/rpc"

// ---------------------------------------------------------------------------------------------------------------
// The API that would have to exist. About 12 names, of which `make`, `of`, `toLayer`, `annotate`, `get`, `set`,
// `update` and `modify` are names upstream already teaches.
// ---------------------------------------------------------------------------------------------------------------

/** Inside a step: the delivery it handles. Named as `Entity.CurrentAddress` is. */
declare class CurrentStep extends Context.Service<CurrentStep, { readonly id: string }>()("@kalfa/program/CurrentStep") {}

/** The right to write, which a step has and an output does not. */
declare class Write extends Context.Service<Write, {}>()("@kalfa/program/State/Write") {}

interface StateClass<Self, A> {
  new(_: never): { readonly Type: A }
  readonly key: string
  readonly schema: Schema.Codec<A, unknown>
  readonly defaultValue: () => A
  readonly Identifier: Self
}
declare const State: {
  /** A keyed, saved state. The class is the key, the type and the requirement, as a service class is. */
  Service<Self>(): <S extends Schema.Top>(
    key: string,
    options: { readonly schema: S; readonly defaultValue: () => S["Type"] }
  ) => StateClass<Self, S["Type"]>
  get<Self, A>(state: StateClass<Self, A>): Effect.Effect<A, never, Self>
  set: {
    <Self, A>(state: StateClass<Self, A>, value: A): Effect.Effect<void, never, Self | Write>
    <A>(value: A): <Self>(state: StateClass<Self, A>) => Effect.Effect<void, never, Self | Write>
  }
  update<Self, A>(state: StateClass<Self, A>, f: (value: A) => A): Effect.Effect<void, never, Self | Write>
  modify<Self, A, B>(state: StateClass<Self, A>, f: (value: A) => readonly [B, A]): Effect.Effect<B, never, Self | Write>
}

type Handlers<In extends Rpc.Any> = {
  readonly [R in In as R["_tag"]]: (
    request: { readonly payload: Rpc.Payload<R> }
  ) => Effect.Effect<void, Rpc.Error<R>, any>
}
type HandlerServices<H> = { [K in keyof H]: H[K] extends (...a: any) => Effect.Effect<any, any, infer R> ? R : never }[keyof H]

interface Program<Name extends string, In extends Rpc.Any, Ev extends Rpc.Any> {
  readonly name: Name
  readonly inputs: ReadonlyMap<string, In>
  readonly events: ReadonlyMap<string, Ev>
  annotate<I, S>(key: Context.Key<I, S>, value: S): Program<Name, In, Ev>
  /** Says one declared event. It goes out when the step is saved, never before. */
  emit<const Tag extends Ev["_tag"]>(
    tag: Tag,
    payload: Rpc.PayloadConstructor<Extract<Ev, { readonly _tag: Tag }>>
  ): Effect.Effect<void, never, CurrentStep>
  of<H extends Handlers<In>>(handlers: H): H
  /** What the build reads stays a requirement of the layer. What a step reads per message is taken out by the run. */
  toLayer<H extends Handlers<In>, RX = never>(
    build: H | Effect.Effect<H, never, RX>
  ): Layer.Layer<never, never, RX | Exclude<HandlerServices<H>, CurrentStep | Write | { readonly Type: any }>>
}
declare const Program: {
  make<const Name extends string, In extends Rpc.Any, Ev extends Rpc.Any = never>(
    name: Name,
    options: { readonly inputs: ReadonlyArray<In>; readonly events?: ReadonlyArray<Ev> }
  ): Program<Name, In, Ev>
  /** Who may send an input: metadata on the input, not on its payload schema. */
  Actions: Context.Reference<ReadonlyArray<string>>
  /** The line a room shows for an event. */
  Words: Context.Reference<((payload: any) => string) | undefined>
}

// ---------------------------------------------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------------------------------------------

class Note extends Schema.Class<Note>("Note")({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean
}) {}

class NotesState extends State.Service<NotesState>()("@kalfa/first/notes/NotesState", {
  schema: Schema.Array(Note),
  defaultValue: () => []
}) {}

const Save = Rpc.make("save", { payload: { text: Schema.NonEmptyString } })
  .annotate(Program.Actions, ["save"])
const Find = Rpc.make("find", { payload: { text: Schema.String } })
  .annotate(Program.Actions, ["find"])
const Archive = Rpc.make("archive", { payload: { id: Schema.Int } })
  .annotate(Program.Actions, ["archive"])

const Saved = Rpc.make("saved", { payload: Note })
  .annotate(Program.Words, (note: Note) => `saved note ${note.id} · ${note.text}`)
const Found = Rpc.make("found", { payload: { text: Schema.String, notes: Schema.Array(Note) } })
const Archived = Rpc.make("archived", { payload: Note })
const Missing = Rpc.make("missing", { payload: { id: Schema.Int } })

/** Keeps short notes. It says only what a person asks for. */
export const Notes = Program.make("notes", {
  inputs: [Save, Find, Archive],
  events: [Saved, Found, Archived, Missing]
})

export const NotesLayer = Notes.toLayer(
  Notes.of({
    save: Effect.fn("Notes.save")(function*({ payload }) {
      const note = yield* State.modify(NotesState, (before) => {
        const note = new Note({ id: before.length + 1, text: payload.text, archived: false })
        return [note, [...before, note]]
      })
      yield* Notes.emit("saved", note)
    }),
    find: Effect.fn("Notes.find")(function*({ payload }) {
      const text = payload.text.toLowerCase()
      const held = (yield* State.get(NotesState)).filter(
        (note) => !note.archived && note.text.toLowerCase().includes(text)
      )
      yield* Notes.emit("found", { text: payload.text, notes: held })
    }),
    archive: Effect.fn("Notes.archive")(function*({ payload }) {
      const before = yield* State.get(NotesState)
      const note = before.find((each) => each.id === payload.id && !each.archived)
      if (note === undefined) return yield* Notes.emit("missing", { id: payload.id })
      const archived = new Note({ ...note, archived: true })
      yield* State.set(NotesState, before.map((each) => (each.id === payload.id ? archived : each)))
      yield* Notes.emit("archived", archived)
    })
  })
)

// What the types hold, each checked by the compiler:
// @ts-expect-error an event the program did not declare
Notes.emit("deleted", { id: 1 })
// @ts-expect-error a payload that does not fit its event
Notes.emit("missing", { id: "one" })
// @ts-expect-error a handler is missing
Notes.of({ save: () => Effect.void, find: () => Effect.void })
