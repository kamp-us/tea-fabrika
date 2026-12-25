import { Effect, Schema } from "effect"
import { Program, State } from "../kalfa/index.ts"
import { Note, Notes } from "./Notes.ts"
import { Watch } from "./Watch.ts"

/** Puts a changed path beside the notes about it. */
export const Brief = Program.make("brief", {
  inputs: {
    heard: Notes.events.found.annotate({ description: "Take the full list of active notes. A search is left out." }),
    changed: Watch.events.changed.annotate({ description: "Say that a path changed, and in which change." })
  },
  events: {
    matched: { path: Schema.String, notes: Schema.Array(Note) },
    unmatched: { path: Schema.String },
    repeated: { path: Schema.String }
  }
})

export const BriefLayer = Brief.toLayer(Effect.gen(function*() {
  /** Every active note, as of the last full list. */
  const notes = yield* State.make("notes", Schema.Array(Note).pipe(Schema.withConstructorDefault(Effect.succeed([]))))
  /** What was told last about each path: the change, and the ids of its notes. */
  const told = yield* State.family("told", Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))))

  return Brief.of({
    heard: ({ notes: all, text }) => (text === "" ? State.set(notes, all) : Effect.void),
    changed: Effect.fnUntraced(function*({ change, path }) {
      const about = (yield* State.get(notes)).filter((note) => note.text.includes(path))
      const telling = JSON.stringify([change, about.map((note) => note.id)])
      if ((yield* State.get(told(path))) === telling) return yield* Brief.emit("repeated", { path })
      yield* State.set(told(path), telling)
      if (about.length === 0) return yield* Brief.emit("unmatched", { path })
      yield* Brief.emit("matched", { path, notes: about })
    })
  })
}))
