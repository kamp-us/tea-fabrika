import { Effect, Schema } from "effect"
import { program, state, step, view } from "../kernel.ts"
import * as Sequence from "../lib/sequence.ts"

export const Note = Schema.Struct({ id: Schema.Number, text: Schema.String, archived: Schema.Boolean })
export type Note = typeof Note.Type

export const notes = state("notes", Schema.Array(Note), () => [])
export const noteIds = Sequence.make("note-ids")

export const Notes = program("notes", {
  inputs: {
    save: Schema.Struct({ text: Schema.String }),
    find: Schema.Struct({ text: Schema.String }),
    archive: Schema.Struct({ id: Schema.Number })
  },
  events: {
    saved: Schema.Struct({ id: Schema.Number }),
    found: Schema.Struct({ notes: Schema.Array(Note) }),
    archived: Schema.Struct({ id: Schema.Number }),
    missing: Schema.Struct({ id: Schema.Number })
  }
})

export const handlers = {
  save: ({ text }: { readonly text: string }) =>
    step("save", Effect.gen(function*() {
      const id = yield* noteIds.next
      yield* notes.update((all) => [...all, { id, text, archived: false }])
      yield* Notes.say("saved", { id })
    })),

  find: ({ text }: { readonly text: string }) =>
    view("find", Effect.gen(function*() {
      const all = yield* notes.get
      yield* Notes.say("found", { notes: all.filter((n) => !n.archived && n.text.includes(text)) })
    })),

  archive: ({ id }: { readonly id: number }) =>
    step("archive", Effect.gen(function*() {
      const all = yield* notes.get
      if (!all.some((n) => n.id === id && !n.archived)) return yield* Notes.say("missing", { id })
      yield* notes.set(all.map((n) => n.id === id ? { ...n, archived: true } : n))
      yield* Notes.say("archived", { id })
    }))
}

export const NotesLive = Notes.toLayer(handlers)
