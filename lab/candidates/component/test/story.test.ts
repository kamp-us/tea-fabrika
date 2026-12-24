/** Upstream's own test tools run the programs with no process, no storage and nothing of Kalfa's but `Step`. */
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Story } from "effect/ui/testing"
import { expect } from "vitest"
import { Step } from "../kalfa/index.ts"
import * as Undo from "../lib/Undo.ts"
import { Events, Message, Notes, Plain } from "../programs/Notes.ts"
import * as W from "../programs/Watch.ts"

it.effect("Notes, plain and with Undo", () => Effect.gen(function*() {
  const note = { id: 1, text: "milk", archived: false }
  const plain = yield* Story.make(Plain, {})
  plain.send(Message.save({ text: "milk" })).emitted(Events.saved({ note }))
  const notes = yield* Story.make(Notes, {})
  const at = { id: "s", at: 0 }
  notes.shared(Step, at).send(Message.save({ text: "milk" })).emitted(Events.saved({ note }))
  notes.send(Undo.Message.undo()).emitted(Undo.Events.undone({ what: "save" }))
  expect(notes.model.notes).toEqual([])
}))

it.effect("Watch: what it asks for is data, and the test gives the answer", () => Effect.gen(function*() {
  const changes = [{ path: "a.ts", change: "1" }]
  const watch = yield* Story.make(W.Watch, { folder: "src", everyMillis: 1000 })
  watch.shared(Step, { id: "s", at: 5 }).send(W.Message.poll())
    .expectExact(W.Look.make({ folder: "src", why: "poll" }))
    .resolve(W.Look, W.Message.looked({ why: "poll", changes }))
    .emitted(W.Events.changed(changes[0]!))
  expect(watch.model).toEqual({ told: { "a.ts": "1" }, next: { due: 1005 } })
}))
