// Two libraries the builder did not write, against the public surface only: Rate and Audit.
import { Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { program, state, step } from "../../contenders/workflow/kernel.ts"
import * as AuditLib from "./lib/audit.ts"
import * as Rate from "./lib/rate.ts"
import { life, rows, sleep, tmpFile } from "./kit.ts"
import { UndoLib } from "./libs.ts"

const none = Schema.Struct({})
class Full extends Schema.TaggedError<Full>()("Full", {}) {}
const rate = Rate.make("mail", { max: 3, per: 600 })
const items = state("items", Schema.Array(Schema.String), () => [])

it("Rate composes: 20 at once let 3 through, a restart keeps the count, a failed step gives its place back", async () => {
  const P = program("mail", { inputs: { send: none, fail: none }, events: { sent: none, refused: none } })
  const Live = P.toLayer({
    send: () => step("send", Effect.flatMap(rate.take, (ok) => P.say(ok ? "sent" : "refused", {}))),
    fail: () => step("fail", Effect.andThen(rate.take, Effect.fail(new Full())), { error: Full }).pipe(Effect.ignore)
  })
  const file = tmpFile()
  const count = (all: Array<any>) => all.flat().filter((e) => e.event === "sent").length
  await life(file, Live, async (l) => {
    await l.run(P.send("m", "f", "fail", {}))
    expect(count(await Promise.all(Array.from({ length: 20 }, (_, i) => l.run(P.send("m", `a${i}`, "send", {})))))).toBe(3)
  })
  await life(file, Live, async (l) => {
    expect(count([await l.run(P.send("m", "b", "send", {}))])).toBe(0)
    await sleep(700)
    expect(count([await l.run(P.send("m", "c", "send", {}))])).toBe(1)
  })
})

const P = program("p", { inputs: { add: none, undo: none }, events: {} })
const handlers = {
  add: () => step("add", Effect.asVoid(items.update((all) => [...all, "x"]))),
  undo: () => step("undo", Effect.asVoid(Effect.flatMap(UndoLib.Undo, (u) => u.undo)))
}
const audited = async (Live: Layer.Layer<never, never, any>) => {
  const file = tmpFile()
  await life(file, Live, async (l) => {
    await l.run(P.send("p", "m1", "add", {}))
    await l.run(P.send("p", "m2", "undo", {}))
  })
  return (rows(file)["p/audit/lines"] ?? []).map((line: any) => line.state)
}
it("Audit composes with Undo only when it is provided in the right order, and both orders compile", async () => {
  const under = P.toLayer(handlers).pipe(Layer.provide(UndoLib.layer().pipe(Layer.provide(AuditLib.layer))))
  // Audit under Undo sees the journal's writes too, as if they were the program's.
  expect(await audited(under)).toEqual(["undo/journal", "items", "items", "undo/journal"])
  const over = P.toLayer(handlers).pipe(Layer.provide(AuditLib.layer.pipe(Layer.provideMerge(UndoLib.layer()))))
  // Audit over Undo: its own lines are journaled, so undo ERASES THE AUDIT LOG, and the undo itself is never audited.
  expect(await audited(over)).toEqual([])
})
