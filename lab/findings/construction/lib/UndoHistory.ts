/**
 * The private history of an undo library: its schema, its fresh value and its moves. It imports nothing but `effect`.
 *
 * It does not say what a change is. Its user hands it a schema for that.
 */
import { Array, Effect, Schema } from "effect"

export const of = <const Change extends Schema.Codec<any, any>>(change: Change) => {
  type Step = ReadonlyArray<Change["Type"]>
  type History = { readonly done: ReadonlyArray<Step>; readonly undone: ReadonlyArray<Step> }
  const Steps = Schema.Array(Schema.Array(change))

  /** `make({})` is the history of a fresh process. Decoding has no default: saved data that lacks a field is refused. */
  const History = Schema.Struct({
    done: Steps.pipe(Schema.withConstructorDefault(Effect.succeed([]))),
    undone: Steps.pipe(Schema.withConstructorDefault(Effect.succeed([])))
  })

  /** A new step drops what could be redone. */
  const remember = (self: History, step: Step, depth = 100): History => ({
    done: Array.takeRight([...self.done, step], depth),
    undone: []
  })
  /** The step to take back, if there is one, and the history after it. */
  const back = (self: History): readonly [Step | undefined, History] => {
    const step = self.done.at(-1)
    return step === undefined ? [undefined, self] : [step, { done: self.done.slice(0, -1), undone: [...self.undone, step] }]
  }
  const forward = (self: History): readonly [Step | undefined, History] => {
    const step = self.undone.at(-1)
    return step === undefined ? [undefined, self] : [step, { done: [...self.done, step], undone: self.undone.slice(0, -1) }]
  }
  return { History, remember, back, forward }
}
