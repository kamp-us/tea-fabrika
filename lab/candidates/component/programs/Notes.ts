import { Schema } from "effect"
import { Component, UiSchema } from "effect/ui"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"

export const Note = Schema.Struct({ id: Schema.Int, text: Schema.NonEmptyString, archived: Schema.Boolean })

export const Message = UiSchema.TaggedEnum({
  save: { text: Schema.NonEmptyString },
  find: { text: Schema.String },
  archive: { id: Schema.Int }
})
export const Events = UiSchema.TaggedEnum({
  saved: { note: Note },
  found: { text: Schema.String, notes: Schema.Array(Note) },
  archived: { note: Note },
  missing: { id: Schema.Int }
})

/** Keeps short notes. It says only what a person asks for. */
export const Plain = Component.define({
  name: "Notes",
  model: Schema.Struct({ ids: Sequence.Sequence, notes: Schema.Array(Note) }),
  message: Message,
  events: Events
}).logic({
  init: () => ({ ids: Sequence.start, notes: [] }),
  update: {
    save: ($, { text }) => {
      const [id, ids] = Sequence.take($.model.ids)
      const note = { id, text, archived: false }
      return $.evolve({ ids, notes: (all) => [...all, note] }).emit(Events.saved({ note }))
    },
    find: ($, { text }) =>
      $.emit(Events.found({ text, notes: $.model.notes.filter((note) => !note.archived && note.text.toLowerCase().includes(text.toLowerCase())) })),
    archive: ($, { id }) => {
      const note = $.model.notes.find((each) => each.id === id && !each.archived)
      if (note === undefined) return $.emit(Events.missing({ id }))
      const archived = { ...note, archived: true }
      return $.evolve({ notes: (all) => all.map((each) => each.id === id ? archived : each) }).emit(Events.archived({ note: archived }))
    }
  }
})

export const Notes = Undo.of(Plain)
