import { Schema } from "effect"
import { Component, UiSchema } from "effect/ui"
import { Note } from "./Notes.ts"

export const Message = UiSchema.TaggedEnum({
  heard: { text: Schema.String, notes: Schema.Array(Note) },
  changed: { path: Schema.String, change: Schema.String }
})
export const Events = UiSchema.TaggedEnum({
  matched: { path: Schema.String, notes: Schema.Array(Note) },
  unmatched: { path: Schema.String },
  repeated: { path: Schema.String }
})

/** Puts a changed path beside the notes about it. Both arrive through connections. */
export const Brief = Component.define({
  name: "Brief",
  model: Schema.Struct({
    /** Every active note, as of the last full list. */
    notes: Schema.Array(Note),
    /** For each path, the change last told and its notes then. */
    told: Schema.Record(Schema.String, Schema.Struct({ change: Schema.String, notes: Schema.Array(Schema.Int) }))
  }),
  message: Message,
  events: Events
}).logic({
  init: () => ({ notes: [], told: {} }),
  update: {
    // A search for some text is not the full list.
    heard: ($, { notes, text }) => text === "" ? $.evolve({ notes }) : $.model,
    changed: ($, { change, path }) => {
      const about = $.model.notes.filter((note) => note.text.includes(path))
      const ids = about.map((note) => note.id)
      const last = $.model.told[path]
      if (last?.change === change && last.notes.join() === ids.join()) return $.emit(Events.repeated({ path }))
      return $.evolve({ told: (told) => ({ ...told, [path]: { change, notes: ids } }) })
        .emit(about.length === 0 ? Events.unmatched({ path }) : Events.matched({ path, notes: about }))
    }
  }
})
