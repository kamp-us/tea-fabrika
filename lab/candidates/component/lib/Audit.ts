/** An audit trail for any program: which message each step took, when, and what it said. `Audit.of(Notes)`. */
import { Effect, Schema } from "effect"
import type { Component } from "effect/ui"
import { extend, forwardOnly } from "../kalfa/Library.ts"

const Line = Schema.Struct({ step: Schema.String, at: Schema.Number, took: Schema.String, said: Schema.Array(Schema.String) })
const Trail = forwardOnly(Schema.Array(Line)).pipe(Schema.withDecodingDefaultKey(Effect.succeed([])))

export const of = <Name extends string, Props, Model, Msg extends { readonly _tag: string }, Events extends { readonly _tag: string }, R>(
  self: Component.Members<Name, Props, Model, Msg, Events, R, never, {}>, options: { readonly limit?: number } = {}
) => extend(self, {
  model: { trail: Trail },
  init: { trail: [] },
  update: (message, { inner, step }) => {
    const { events, model } = inner(message)
    const line = { step: step.id, at: step.at, took: message._tag, said: events.map((event) => event._tag) }
    return { events, model: { ...model, trail: [...model.trail, line].slice(-(options.limit ?? 1000)) } }
  }
})
