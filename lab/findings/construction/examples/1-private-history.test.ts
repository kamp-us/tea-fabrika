/**
 * Shows: a library owns a local schema for its private undo history and restores it from saved bytes with `effect` alone.
 * No Kalfa import is in this file or in `lib/UndoHistory.ts`. The last test shows what is then still missing.
 */
import { readFileSync } from "node:fs"

import { Effect, JsonPatch, Schema } from "effect"
import { expect, it } from "vitest"

import * as UndoHistory from "../lib/UndoHistory.ts"

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String })
const Notes = Schema.Struct({
  notes: Schema.Array(Note).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
  nextId: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1)))
})
/** What one step did to the list of notes, both ways. The counter is not in it, so undo gives no id back. */
const Undo = UndoHistory.of(Schema.Struct({ redo: Schema.Json, undo: Schema.Json }))

/** Each owner saves its own bytes and reads them back strictly. */
const saved = <S extends Schema.Codec<any, any>>(schema: S) => {
  const codec = Schema.fromJsonString(schema)
  return { write: Schema.encodeSync(codec), read: (bytes: string): S["Type"] => Schema.decodeSync(codec)(bytes, { onExcessProperty: "error" }) }
}
const [notesFile, historyFile] = [saved(Notes), saved(Undo.History)]

const fresh = () => ({ ...Notes.make({}), history: Undo.History.make({}) })
type Memory = ReturnType<typeof fresh>
const patch = (ops: unknown, notes: Memory["notes"]) => JsonPatch.apply(ops as JsonPatch.JsonPatch, notes) as Memory["notes"]

const save = (self: Memory, text: string): Memory => {
  const notes = [...self.notes, { id: self.nextId, text }]
  const change = { redo: JsonPatch.get(self.notes, notes) as any, undo: JsonPatch.get(notes, self.notes) as any }
  return { notes, nextId: self.nextId + 1, history: Undo.remember(self.history, [change]) }
}
const undo = (self: Memory): Memory => {
  const [step = [], history] = Undo.back(self.history)
  return { ...self, history, notes: step.reduceRight((notes, change) => patch(change.undo, notes), self.notes) }
}
const redo = (self: Memory): Memory => {
  const [step = [], history] = Undo.forward(self.history)
  return { ...self, history, notes: step.reduce((notes, change) => patch(change.redo, notes), self.notes) }
}
const write = ({ history, ...notes }: Memory) => ({ notes: notesFile.write(notes), history: historyFile.write(history) })
const read = (bytes: ReturnType<typeof write>): Memory => ({ ...notesFile.read(bytes.notes), history: historyFile.read(bytes.history) })
const texts = (self: Memory) => self.notes.map(({ id, text }) => `${id} ${text}`)

it("undo and redo go on from the saved bytes, and an undone note's id is not given again", () => {
  const before = undo(save(save(fresh(), "milk"), "bread"))
  const after = read(write(before))
  expect(texts(after)).toEqual(["1 milk"])
  expect(texts(redo(after))).toEqual(["1 milk", "2 bread"])
  expect(texts(undo(after))).toEqual([])
  expect(texts(save(after, "eggs"))).toEqual(["1 milk", "3 eggs"])
})

it("the history is private: two copies with the same notes undo differently after they are read back", () => {
  const straight = save(fresh(), "milk")
  const around = undo(save(save(fresh(), "milk"), "bread"))
  expect(texts(read(write(straight)))).toEqual(texts(read(write(around))))
  expect(texts(redo(read(write(straight))))).toEqual(["1 milk"])
  expect(texts(redo(read(write(around))))).toEqual(["1 milk", "2 bread"])
})

it("the library imports effect and nothing else", () => {
  const source = readFileSync(new URL("../lib/UndoHistory.ts", import.meta.url), "utf8")
  expect([...source.matchAll(/from "(.*)"/g)].map((found) => found[1])).toEqual(["effect"])
})

it("MISSING without Kalfa: a stop between the two writes keeps the note and not its history, and undo takes back the wrong step", () => {
  const one = write(save(fresh(), "milk"))
  const two = write(save(read(one), "bread"))
  const cut = read({ notes: two.notes, history: one.history })
  expect(texts(cut)).toEqual(["1 milk", "2 bread"])
  // The person's last act was "bread". Undo takes "milk", because that is the last step its history holds.
  expect(texts(undo(cut))).toEqual(["2 bread"])
})
