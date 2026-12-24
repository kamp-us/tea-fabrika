// Notes with undo. The opt-in is: two inputs, two handlers, one layer.
import { Effect, Layer, Schema } from "effect"
import { program, step } from "../kernel.ts"
import * as UndoLib from "../lib/undo.ts"
import { handlers, noteIds, Notes } from "./notes.ts"

export const NotesU = program("notes-undo", {
  inputs: { ...Notes.shape.inputs, undo: Schema.Struct({}), redo: Schema.Struct({}) },
  events: { ...Notes.shape.events, undone: Schema.Struct({}), redone: Schema.Struct({}), nothing: Schema.Struct({}) }
})

export const NotesULive = NotesU.toLayer({
  ...handlers,
  undo: () => step("undo", Effect.gen(function*() {
    const undo = yield* UndoLib.Undo
    yield* NotesU.say((yield* undo.undo) ? "undone" : "nothing", {})
  })),
  redo: () => step("redo", Effect.gen(function*() {
    const undo = yield* UndoLib.Undo
    yield* NotesU.say((yield* undo.redo) ? "redone" : "nothing", {})
  }))
}).pipe(
  // The sequence is left out on purpose: an id that was handed out is never handed out again, undo or not.
  Layer.provide(UndoLib.layer({ skip: (name) => name === noteIds.name }))
)
