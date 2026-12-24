/**
 * The second reading: every program is an upstream component. Here are Sequence and Undo written for it, and the three
 * programs that use them. Nothing in this file is a stub: it is `effect/ui` 4.2.2 as it ships.
 */
import { Schema } from "effect"
import { Component, UiSchema } from "effect/ui"
import { Change, Note, WatchEvents } from "./component-programs.ts"

// ---- Sequence: a schema for a piece of the model, and a pure function over it ------------------------------------

export const Sequence = {
  Model: Schema.Struct({ next: Schema.Int }),
  initial: { next: 1 },
  next: (self: { readonly next: number }) => [self.next, { next: self.next + 1 }] as const
}

// ---- Undo: a wrapper around the model ----------------------------------------------------------------------------

export interface Timeline<A> {
  readonly past: ReadonlyArray<A>
  readonly present: A
  readonly future: ReadonlyArray<A>
}

export const Undo = {
  /** The model of a program that can be undone: the program's own model, with its past and its future. */
  Model: <S extends Schema.Top>(model: S) =>
    Schema.Struct({ past: Schema.Array(model), present: model, future: Schema.Array(model) }),
  initial: <A>(present: A): Timeline<A> => ({ past: [], present, future: [] }),
  /** Every handler of the program must call this in place of `$.evolve`. */
  step: <A>(self: Timeline<A>, present: A): Timeline<A> => ({ past: [...self.past, self.present], present, future: [] }),
  /** `keep` puts back what must not be undone, which only the program can name. */
  undo: <A>(self: Timeline<A>, keep: (before: A, now: A) => A): Timeline<A> | undefined => {
    const before = self.past.at(-1)
    return before && {
      past: self.past.slice(0, -1),
      present: keep(before, self.present),
      future: [self.present, ...self.future]
    }
  },
  redo: <A>(self: Timeline<A>, keep: (after: A, now: A) => A): Timeline<A> | undefined => {
    const [after, ...future] = self.future
    return after && { past: [...self.past, self.present], present: keep(after, self.present), future }
  },
  messages: { undo: {}, redo: {} },
  events: { undone: {}, redone: {}, nothingToUndo: {}, nothingToRedo: {} }
}

// ---- Notes with both ---------------------------------------------------------------------------------------------

const Own = Schema.Struct({ ids: Sequence.Model, notes: Schema.Array(Note) })
type Own = typeof Own.Type
const keepIds = (then: Own, now: Own): Own => ({ ...then, ids: now.ids })

export const NotesMessage = UiSchema.TaggedEnum({
  save: { text: Schema.NonEmptyString },
  find: { text: Schema.String },
  archive: { id: Schema.Int },
  ...Undo.messages
})
export const NotesEvents = UiSchema.TaggedEnum({
  saved: { note: Note },
  found: { text: Schema.String, notes: Schema.Array(Note) },
  archived: { note: Note },
  missing: { id: Schema.Int },
  ...Undo.events
})

export const Notes = Component.define({
  name: "Notes",
  model: Undo.Model(Own),
  message: NotesMessage,
  events: NotesEvents
}).logic({
  init: () => Undo.initial<Own>({ ids: Sequence.initial, notes: [] }),
  update: {
    save: ($, { text }) => {
      const { present } = $.model
      const [id, ids] = Sequence.next(present.ids)
      const note: Note = { id, text, archived: false }
      return $.set(Undo.step($.model, { ids, notes: [...present.notes, note] })).emit(NotesEvents.saved({ note }))
    },
    find: ($, { text }) =>
      $.emit(NotesEvents.found({
        text,
        notes: $.model.present.notes.filter((note) => !note.archived && note.text.includes(text))
      })),
    archive: ($, { id }) => {
      const { present } = $.model
      const note = present.notes.find((note) => note.id === id && !note.archived)
      if (note === undefined) return $.emit(NotesEvents.missing({ id }))
      const archived = { ...note, archived: true }
      const notes = present.notes.map((note) => (note.id === id ? archived : note))
      return $.set(Undo.step($.model, { ...present, notes })).emit(NotesEvents.archived({ note: archived }))
    },
    undo: ($) => {
      const next = Undo.undo($.model, keepIds)
      return next === undefined ? $.emit(NotesEvents.nothingToUndo()) : $.set(next).emit(NotesEvents.undone())
    },
    redo: ($) => {
      const next = Undo.redo($.model, keepIds)
      return next === undefined ? $.emit(NotesEvents.nothingToRedo()) : $.set(next).emit(NotesEvents.redone())
    }
  }
})

// ---- Brief -------------------------------------------------------------------------------------------------------

const BriefMessage = UiSchema.TaggedEnum({
  heard: { text: Schema.String, notes: Schema.Array(Note) },
  changed: Change.fields
})
export const BriefEvents = UiSchema.TaggedEnum({
  matched: { path: Schema.String, notes: Schema.Array(Note) },
  unmatched: { path: Schema.String },
  repeated: { path: Schema.String }
})

export const Brief = Component.define({
  name: "Brief",
  model: Schema.Struct({ notes: Schema.Array(Note), told: Schema.Record(Schema.String, Schema.String) }),
  message: BriefMessage,
  events: BriefEvents
}).logic({
  init: () => ({ notes: [], told: {} }),
  update: {
    heard: ($, { notes, text }) => (text === "" ? $.evolve({ notes }) : $.model),
    changed: ($, { change, path }) => {
      const about = $.model.notes.filter((note) => note.text.includes(path))
      const telling = JSON.stringify([change, about.map((note) => note.id)])
      if ($.model.told[path] === telling) return $.emit(BriefEvents.repeated({ path }))
      return $.evolve({ told: (told) => ({ ...told, [path]: telling }) }).emit(
        about.length === 0 ? BriefEvents.unmatched({ path }) : BriefEvents.matched({ path, notes: about })
      )
    }
  }
})
export { BriefMessage, WatchEvents }
