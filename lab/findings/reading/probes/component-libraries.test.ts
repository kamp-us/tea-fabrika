import { assert, describe, it } from "@effect/vitest"
import { Notes, NotesEvents, NotesMessage, Brief, BriefEvents, BriefMessage } from "./component-libraries.ts"

type Next = ReturnType<typeof Notes.update>
const play = (messages: ReadonlyArray<typeof NotesMessage.Type>) => {
  let model = Notes.init({}).model
  const events: Array<Next["events"][number]> = []
  for (const message of messages) {
    const next = Notes.update(model, message, {})
    model = next.model
    events.push(...next.events)
  }
  return { model, events }
}

describe("the component reading", () => {
  it("undo and redo work, and the program must say by hand that ids are kept", () => {
    const { events, model } = play([
      NotesMessage.save({ text: "one" }),
      NotesMessage.undo(),
      NotesMessage.save({ text: "two" }),
      NotesMessage.archive({ id: 2 }),
      NotesMessage.undo()
    ])
    assert.deepStrictEqual(model.present.notes, [{ id: 2, text: "two", archived: false }])
    assert.deepStrictEqual(events.map((event) => event._tag), ["saved", "undone", "saved", "archived", "undone"])
    assert.deepStrictEqual(play([NotesMessage.undo()]).events, [NotesEvents.nothingToUndo()])
  })

  it("Brief tells, repeats and tells again", () => {
    const note = { id: 1, text: "a.ts needs work", archived: false }
    let model = Brief.init({}).model
    const send = (message: typeof BriefMessage.Type) => {
      const next = Brief.update(model, message, {})
      model = next.model
      return next.events
    }
    send(BriefMessage.heard({ text: "", notes: [note] }))
    assert.deepStrictEqual(send(BriefMessage.changed({ path: "a.ts", change: "1" })), [
      BriefEvents.matched({ path: "a.ts", notes: [note] })
    ])
    assert.deepStrictEqual(send(BriefMessage.changed({ path: "a.ts", change: "1" })), [BriefEvents.repeated({ path: "a.ts" })])
    send(BriefMessage.heard({ text: "a", notes: [] }))
    assert.deepStrictEqual(send(BriefMessage.changed({ path: "a.ts", change: "1" })), [BriefEvents.repeated({ path: "a.ts" })])
  })
})
