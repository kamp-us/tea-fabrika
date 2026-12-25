/** Two live copies of one process. Each test named BREAKS passes while the failure is there. */
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Command, Component, UiSchema } from "effect/ui"
import { expect } from "vitest"
import { Journal, Outside, Process } from "../../../candidates/component/kalfa/index.ts"
import { Message, Notes } from "../../../candidates/component/programs/Notes.ts"
import { life, settle } from "../kit.ts"

it.effect("BREAKS C5: the newest open does not own the journal. The old copy writes first and the new one is the one that stops", () => Effect.gen(function*() {
  yield* life(new Map(), Effect.gen(function*() {
    const old = yield* Process.make(Notes, { id: "n" })
    const fresh = yield* Process.make(Notes, { id: "n" })
    yield* old.send(Message.save({ text: "from the old copy" }))
    expect(yield* Effect.flip(fresh.send(Message.save({ text: "from the new copy" })))).toMatchObject({ _tag: "Closed", reason: "taken" })
  }))
}))

it.effect("BREAKS C5b: a copy that lost and is not asked to write goes on answering from old state", () => Effect.gen(function*() {
  yield* life(new Map(), Effect.gen(function*() {
    const old = yield* Process.make(Notes, { id: "n" })
    const fresh = yield* Process.make(Notes, { id: "n" })
    yield* fresh.send(Message.save({ text: "new" }))
    expect((yield* old.model).notes).toEqual([])
  }))
}))

for (const [name, outside] of [["upstream", Outside.upstream], ["owned", Outside.owned]] as const)
  it.effect(`BREAKS C4: a copy that lost its journal goes on with its outside work (${name})`, () => Effect.gen(function*() {
    const M = UiSchema.TaggedEnum({ pay: {}, note: {}, paid: {} })
    const paid: Array<string> = []
    const shop = (who: string) => {
      const Pay = Command.make("Pay", {}, () => Effect.gen(function*() { yield* Effect.sleep("1 second"); paid.push(who); return M.paid() }))
      return Component.define({ name: "Shop", model: Schema.Int, message: M }).logic({ init: () => 0, update: { pay: ($) => $.run(Pay.make()), note: ($) => $.model + 1, paid: ($) => $.model } })
    }
    yield* life(new Map(), Effect.gen(function*() {
      const old = yield* Process.make(shop("old"), { id: "s", outside })
      yield* old.send(M.pay())
      const fresh = yield* Process.make(shop("fresh"), { id: "s", outside })
      yield* fresh.send(M.note())
      expect((yield* Effect.flip(old.send(M.note())))._tag).toBe("Closed")
      // The old copy knows it is Closed. Its payment still goes out, beside the new copy's.
      yield* TestClock.adjust("1 second")
      yield* settle
      expect([...paid].sort()).toEqual(["fresh", "old"])
    }))
  }))
