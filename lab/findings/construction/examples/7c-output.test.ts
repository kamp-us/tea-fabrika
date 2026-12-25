/** Shows: an output is what is true now, read from kept steps. It has no caller, no `ref` and no record, so it is never lost and never old. */
import { Array, Effect, Schema } from "effect"
import { expect, it } from "vitest"

import { Program, State } from "../kalfa/index.ts"
import * as Call from "../lib/Call.ts"
import * as Output from "../lib/Output.ts"
import { Active, Archive, Notes, NotesLayer, Save, Search } from "../programs/NotesWithReplies.ts"
import { folder, gate, one, rows, until } from "../test/support.ts"

it("a reader that heard nothing gets the active notes, after a reopen and an undo too, and leaves no row", async () => {
  const dir = folder()
  const p = await one(dir, Notes, NotesLayer)
  for (const text of ["milk", "bread"]) await p.run(Call.ask(p.p, Save, { text }, { ref: text }))
  const old = await p.run(Call.ask(p.p, Search, { text: "" }, { ref: "s" }))
  await p.run(Call.ask(p.p, Archive, { id: 1 }, { ref: "a" }))
  await p.kill()

  const again = await one(dir, Notes, NotesLayer)
  const before = rows(dir, "").length
  const texts = async () => (await again.run(Active.read(again.p))).map(({ text }) => text)
  expect(await texts()).toEqual(["bread"])
  expect(rows(dir, "").length).toBe(before)
  // Beside it, the search asked again under its old ref answers what was true at its own step.
  expect(await again.run(Call.ask(again.p, Search, { text: "" }, { ref: "s" }))).toEqual(old)
  await again.tell("undo")
  expect(await texts()).toEqual(["milk", "bread"])
})

const P = Program.make("p", { inputs: { add: {} } })
const List = Output.make("list", Schema.Array(Schema.Int))
const Ints = Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([])))

it("a read in the middle of a step sees the last kept step, and does not wait", async () => {
  const hold = gate()
  let written = false
  const p = await one(folder(), P, P.toLayer(Effect.gen(function*() {
    const list = yield* State.make("list", Ints)
    yield* List.from(State.get(list))
    return { add: () => State.update(list, Array.append(1)).pipe(Effect.andThen(Effect.sync(() => (written = true))), Effect.andThen(hold.wait)) }
  })))
  const step = p.tell("add")
  await until(() => written)
  expect(await p.run(List.read(p.p))).toEqual([])
  hold.open()
  await step
  expect(await p.run(List.read(p.p))).toEqual([1])
})

it("an output that writes does not compile", () => {
  const wrong = Effect.gen(function*() {
    const list = yield* State.make("list", Ints)
    // @ts-expect-error: it needs a step
    yield* List.from(Effect.as(State.set(list, [1]), [1]))
  })
  expect(Effect.isEffect(wrong)).toBe(true)
})
