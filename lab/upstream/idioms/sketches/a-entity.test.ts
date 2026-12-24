/**
 * Rendering A of Notes: nothing but upstream. The protocol is a list of `Rpc`s, the program is a cluster `Entity`,
 * the handlers are a layer, and the state is one key in a `KeyValueStore` read through a schema.
 *
 * This file runs. It shows how the program reads when Effect owns the whole shape, and the test at the end shows
 * what that shape does not give: an event is only the reply to its own request, and a write is not tied to the step.
 */
import { assert, describe, it } from "@effect/vitest"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { ClusterSchema, Entity, ShardingConfig } from "effect/cluster"
import { KeyValueStore } from "effect/persistence"
import { Rpc } from "effect/rpc"

// One schema class per thing, as `Schema.Class` in upstream's ai-docs.
class Note extends Schema.Class<Note>("Note")({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean
}) {}

class NoteMissing extends Schema.TaggedError<NoteMissing>()("NoteMissing", { id: Schema.Int }) {}

// A piece of metadata is a `Context.Reference`, as `ClusterSchema.Persisted` is. The default covers every Rpc
// that says nothing.
const Actions = Context.Reference<ReadonlyArray<string>>("lab/idioms/Actions", { defaultValue: () => [] })

// Each message is a value of its own: name first, then `payload`, `success`, `error`.
const Save = Rpc.make("Save", { payload: { text: Schema.NonEmptyString }, success: Note })
  .annotate(Actions, ["save"])
  .annotate(ClusterSchema.Persisted, true)
const Find = Rpc.make("Find", { payload: { text: Schema.String }, success: Schema.Array(Note) })
  .annotate(Actions, ["find"])
const Archive = Rpc.make("Archive", { payload: { id: Schema.Int }, success: Note, error: NoteMissing })
  .annotate(Actions, ["archive"])
  .annotate(ClusterSchema.Persisted, true)

export const Notes = Entity.make("Notes", [Save, Find, Archive])

// Declared once, implemented later. What the handlers need is read when the layer is built.
export const NotesLayer = Notes.toLayer(
  Effect.gen(function*() {
    const address = yield* Entity.CurrentAddress
    const store = KeyValueStore.toSchemaStore(yield* KeyValueStore.KeyValueStore, Schema.Array(Note))
    const key = `notes/${address.entityId}`
    const read = store.get(key).pipe(Effect.map(Option.getOrElse((): ReadonlyArray<Note> => [])), Effect.orDie)
    const write = (notes: ReadonlyArray<Note>) => Effect.orDie(store.set(key, notes))

    return Notes.of({
      Save: Effect.fn("Notes.Save")(function*({ payload }) {
        const before = yield* read
        const note = new Note({ id: before.length + 1, text: payload.text, archived: false })
        yield* write([...before, note])
        return note
      }),
      Find: Effect.fn("Notes.Find")(function*({ payload }) {
        const text = payload.text.toLowerCase()
        return (yield* read).filter((note) => !note.archived && note.text.toLowerCase().includes(text))
      }),
      Archive: Effect.fn("Notes.Archive")(function*({ payload }) {
        const before = yield* read
        const note = before.find((each) => each.id === payload.id && !each.archived)
        if (note === undefined) return yield* new NoteMissing({ id: payload.id })
        const archived = new Note({ ...note, archived: true })
        yield* write(before.map((each) => (each.id === payload.id ? archived : each)))
        return archived
      })
    })
  })
)

describe("rendering A, Notes as an upstream Entity", () => {
  const TestLayer = Layer.mergeAll(KeyValueStore.layerMemory, ShardingConfig.layer())

  it.effect("saves, finds and archives through a typed client", () =>
    Effect.gen(function*() {
      const clientFor = yield* Entity.makeTestClient(Notes, NotesLayer)
      const mine = yield* clientFor("mine")
      const other = yield* clientFor("other")

      const saved = yield* mine.Save({ text: "Buy oat milk" })
      assert.strictEqual(saved.id, 1)
      yield* mine.Save({ text: "README.md needs a setup part" })
      assert.deepStrictEqual((yield* mine.Find({ text: "setup" })).map((note) => note.id), [2])
      assert.strictEqual((yield* mine.Archive({ id: 1 })).archived, true)

      // A typed error comes back by its tag.
      const missing = yield* mine.Archive({ id: 1 }).pipe(Effect.flip)
      assert.strictEqual(missing._tag, "NoteMissing")

      // Two processes of one program do not share notes: the id is part of the key.
      assert.deepStrictEqual(yield* other.Find({ text: "" }), [])
    }).pipe(Effect.provide(TestLayer)))

  it.effect("the metadata is read back from the declaration, with no handler in sight", () =>
    Effect.sync(() => {
      const described = [...Notes.protocol.requests.values()].map((rpc) => ({
        name: rpc._tag,
        actions: Context.get(rpc.annotations, Actions),
        persisted: Context.get(rpc.annotations, ClusterSchema.Persisted)
      }))
      assert.deepStrictEqual(described, [
        { name: "Save", actions: ["save"], persisted: true },
        { name: "Find", actions: ["find"], persisted: false },
        { name: "Archive", actions: ["archive"], persisted: true }
      ])
    }))
})
