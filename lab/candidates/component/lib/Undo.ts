/**
 * Undo and redo for any program: `Undo.of(Notes)`. It keeps, as JSON patches, what each step changed in the Model and
 * takes it back in one step. It leaves alone what a library marked `forwardOnly`, so nobody has to list it.
 */
import { Effect, JsonPatch, Schema } from "effect"
import { type Component, UiSchema } from "effect/ui"
import { decodeSync, encoder } from "../kalfa/Encoding.ts"
import { extend, forwardOnly, isForwardOnly, structOf } from "../kalfa/Library.ts"

export const Message = UiSchema.TaggedEnum({ undo: {}, redo: {} })
export const Events = UiSchema.TaggedEnum({ undone: { what: Schema.String }, redone: { what: Schema.String }, nothingToUndo: {}, nothingToRedo: {} })

const Patch = Schema.Array(Schema.Json)
const Change = Schema.Struct({ what: Schema.String, back: Patch, forth: Patch })
const nothing = { past: [], future: [] }
const State = forwardOnly(Schema.Struct({ past: Schema.Array(Change), future: Schema.Array(Change) }))
  .pipe(Schema.withDecodingDefaultKey(Effect.succeed(nothing)))

export const of = <Name extends string, Props, Model, Msg extends { readonly _tag: string }, Events_, R>(
  self: Component.Members<Name, Props, Model, Msg, Events_, R, never, {}>, options: { readonly limit?: number } = {}
) => {
  const limit = options.limit ?? 100
  const kept = Object.fromEntries(Object.entries(structOf(self).fields).filter(([, field]) => !isForwardOnly(field as Schema.Top)))
  const tracked = Schema.Struct(kept)
  const encode = encoder(tracked)
  const pick = (model: object) => Object.fromEntries(Object.keys(kept).filter((key) => key in model).map((key) => [key, (model as any)[key]]))
  const patch = (model: object, change: ReadonlyArray<Schema.Json>): object =>
    decodeSync(tracked, JsonPatch.apply(change as JsonPatch.JsonPatch, encode(pick(model))))
  return extend(self as Component.Members<Name, Props, Model & object, Msg, Events_, R, never, {}>, {
    model: { undo: State },
    init: { undo: nothing },
    message: Message,
    events: Events,
    update: (message, { inner, model }): any => {
      const { future, past } = model.undo
      if (message._tag === "undo") {
        const last = past.at(-1)
        if (last === undefined) return { model, events: [Events.nothingToUndo()] }
        return { model: { ...model, ...patch(model, last.back), undo: { past: past.slice(0, -1), future: [...future, last] } }, events: [Events.undone({ what: last.what })] }
      }
      if (message._tag === "redo") {
        const next = future.at(-1)
        if (next === undefined) return { model, events: [Events.nothingToRedo()] }
        return { model: { ...model, ...patch(model, next.forth), undo: { past: [...past, next], future: future.slice(0, -1) } }, events: [Events.redone({ what: next.what })] }
      }
      const after = inner(message as Msg)
      const from = encode(pick(model))
      const to = encode(pick(after.model))
      const back = JsonPatch.get(to, from) as ReadonlyArray<Schema.Json>
      if (back.length === 0) return after
      const change = { what: message._tag, back, forth: JsonPatch.get(from, to) as ReadonlyArray<Schema.Json> }
      return { model: { ...after.model, undo: { past: [...past, change].slice(-limit), future: [] } }, events: after.events }
    }
  })
}
