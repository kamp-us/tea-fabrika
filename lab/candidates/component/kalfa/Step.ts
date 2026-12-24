/**
 * What a pure `update` may know about the step it is in: the input's id and the time it was taken. Both are saved with
 * the step, so running the step again gives the same answer. A program lists it as upstream lists shared state:
 * `reads: { step: Step }`, then `$.reads.step.at`.
 */
import { Schema } from "effect"
import { Component } from "effect/ui"

export const Step = Component.sharedKey({
  name: "kalfa/Step",
  schema: Schema.Struct({ id: Schema.String, at: Schema.Number })
})
export interface StepInfo { readonly id: string; readonly at: number }
/** The requirement `reads: { step: Step }` adds. A process always meets it. */
export type StepService = Component.Shared<"kalfa/Step">
