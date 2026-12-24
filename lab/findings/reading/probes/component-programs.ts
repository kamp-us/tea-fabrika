/**
 * Notes and Watch written as upstream components (`effect/ui`), with no view and nothing owned by Kalfa.
 * The point of the probe: is `Component` a real precedent for a Kalfa program, or only a look-alike?
 */
import { Context, Effect, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"

// ---- Notes ----------------------------------------------------------------------------------------------------

export const Note = Schema.Struct({ id: Schema.Int, text: Schema.NonEmptyString, archived: Schema.Boolean })
export type Note = typeof Note.Type

export const NotesMessage = UiSchema.TaggedEnum({
  save: { text: Schema.NonEmptyString },
  find: { text: Schema.String },
  archive: { id: Schema.Int }
})
export const NotesEvents = UiSchema.TaggedEnum({
  saved: { note: Note },
  found: { text: Schema.String, notes: Schema.Array(Note) },
  archived: { note: Note },
  missing: { id: Schema.Int }
})

export const Notes = Component.define({
  name: "Notes",
  model: Schema.Struct({ nextId: Schema.Int, notes: Schema.Array(Note) }),
  message: NotesMessage,
  events: NotesEvents
}).logic({
  init: () => ({ nextId: 1, notes: [] }),
  update: {
    save: ($, { text }) => {
      const note: Note = { id: $.model.nextId, text, archived: false }
      return $.evolve({ nextId: (n) => n + 1, notes: (all) => [...all, note] }).emit(NotesEvents.saved({ note }))
    },
    find: ($, { text }) =>
      $.emit(NotesEvents.found({ text, notes: $.model.notes.filter((n) => !n.archived && n.text.includes(text)) })),
    archive: ($, { id }) => {
      const note = $.model.notes.find((n) => n.id === id && !n.archived)
      if (note === undefined) return $.emit(NotesEvents.missing({ id }))
      const archived = { ...note, archived: true }
      return $.evolve({ notes: (all) => all.map((n) => (n.id === id ? archived : n)) })
        .emit(NotesEvents.archived({ note: archived }))
    }
  }
})

// ---- Watch ----------------------------------------------------------------------------------------------------

export const Change = Schema.Struct({ path: Schema.String, change: Schema.String })
export class Worktree extends Context.Service<Worktree, {
  readonly changes: (folder: string) => Effect.Effect<ReadonlyArray<typeof Change.Type>>
}>()("lab/reading/Worktree") {}

export const WatchMessage = UiSchema.TaggedEnum({
  scan: {},
  scannedFolder: { changes: Schema.Array(Change) }
})
export const WatchEvents = UiSchema.TaggedEnum({
  scanned: { changes: Schema.Array(Change) },
  changed: { path: Schema.String, change: Schema.String }
})

/** The host call. `update` returns it as data, and its answer comes back as a message. */
export class ScanFolder extends Command.Service<ScanFolder>()("lab/reading/ScanFolder", {
  args: { folder: Schema.String },
  success: WatchMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const worktree = yield* Worktree
    return ({ folder }) =>
      Effect.map(worktree.changes(folder), (changes) => WatchMessage.scannedFolder({ changes }))
  }))
}

export const Watch = Component.define({
  name: "Watch",
  props: Schema.Struct({ folder: Schema.String }),
  model: Schema.Struct({ told: Schema.Record(Schema.String, Schema.String) }),
  message: WatchMessage,
  events: WatchEvents
}).logic({
  init: () => ({ told: {} }),
  update: {
    scan: ($) => $.run(ScanFolder.make({ folder: $.props.folder })),
    scannedFolder: ($, { changes }) =>
      $.evolve({ told: Object.fromEntries(changes.map((c) => [c.path, c.change])) }).emit(
        WatchEvents.scanned({ changes }),
        ...changes.filter((c) => $.model.told[c.path] !== c.change).map((c) => WatchEvents.changed(c))
      )
  }
})
