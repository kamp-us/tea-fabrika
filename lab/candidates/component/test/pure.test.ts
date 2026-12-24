import { expect, it } from "vitest"
import { random } from "../../../conformance/model.ts"
import * as Undo from "../lib/Undo.ts"
import { Message, Notes } from "../programs/Notes.ts"

it("a step is a plain function: 100,000 drawn steps, and undo then redo is the way back", () => {
  const next = random(3)
  let model = Notes.init({} as never).model
  let checked = 0
  for (let n = 0; n < 100_000; n++) {
    if (n % 200 === 0) model = Notes.init({} as never).model
    const drawn = next()
    const message = drawn < 0.5 ? Message.save({ text: `${n}` }) : drawn < 0.8 ? Message.archive({ id: 1 + Math.floor(next() * 50) })
      : drawn < 0.9 ? Undo.Message.undo() : Undo.Message.redo()
    const before = model
    const step = (at: typeof model, taken: typeof message) => Notes.update(at, taken as never, {} as never, undefined, { "kalfa/step": { id: "x", at: 0 } } as never).model
    model = step(before, message)
    if (message._tag === "undo" || message._tag === "redo" || model.undo.past.length === before.undo.past.length) continue
    const back = step(model, Undo.Message.undo())
    expect(JSON.stringify(back.notes) === JSON.stringify(before.notes)).toBe(true)
    expect(JSON.stringify(step(back, Undo.Message.redo()).notes) === JSON.stringify(model.notes)).toBe(true)
    checked++
  }
  expect(checked).toBeGreaterThan(40_000)
})
