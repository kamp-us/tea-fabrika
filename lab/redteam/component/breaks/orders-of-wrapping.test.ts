/** Four wrappers in all 24 orders: data saved under one order, opened under each other one, then undone. */
import { it } from "@effect/vitest"
import { Effect, Exit, Schema } from "effect"
import { expect } from "vitest"
import { type Journal, Process } from "../../../candidates/component/kalfa/index.ts"
import { extend } from "../../../candidates/component/kalfa/Library.ts"
import * as Audit from "../../../candidates/component/lib/Audit.ts"
import * as RateLimit from "../../../candidates/component/lib/RateLimit.ts"
import * as Undo from "../../../candidates/component/lib/Undo.ts"
import { Message, Plain } from "../../../candidates/component/programs/Notes.ts"
import { life } from "../kit.ts"

type P = typeof Plain
/** A library whose field should go back with an undo, as most will: which message came last. */
const Last = (self: P) => extend(self, { model: { last: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))) }, init: { last: "" },
  update: (message, { inner }) => { const after = inner(message); return { ...after, model: { ...after.model, last: message._tag } } } }) as unknown as P
const wrappers = { undo: (p: P) => Undo.of(p) as unknown as P, audit: (p: P) => Audit.of(p) as unknown as P, limit: (p: P) => RateLimit.of(p, "save", { max: 9, per: "1 minute" }) as unknown as P, last: Last }
type Name = keyof typeof wrappers
const orders = (names: ReadonlyArray<Name>): ReadonlyArray<ReadonlyArray<Name>> => names.length === 0 ? [[]] : names.flatMap((name) => orders(names.filter((each) => each !== name)).map((rest) => [name, ...rest]))
const build = (order: ReadonlyArray<Name>) => order.reduce<P>((p, name) => wrappers[name](p), Plain)

it.effect("BREAKS U3, counted: 576 pairs of orders all open. In 144 of them undo is refused, all where `last` moved from inside Undo to outside", () => Effect.gen(function*() {
  const all = orders(["undo", "audit", "limit", "last"])
  const inside = (order: ReadonlyArray<Name>) => order.indexOf("last") < order.indexOf("undo")
  let refused = 0
  for (const from of all) {
    const saved: Journal.MemoryStore = new Map()
    yield* life(saved, Effect.gen(function*() {
      const p = yield* Process.make(build(from), { id: "n" })
      yield* p.send(Message.save({ text: "one" }))
      yield* p.send(Message.save({ text: "two" }))
      yield* p.send(Message.archive({ id: 1 }))
    }))
    for (const to of all) {
      const store: Journal.MemoryStore = structuredClone(saved)
      const exit = yield* life(store, Effect.flatMap(Process.make(build(to), { id: "n" }), (p) => Effect.andThen(Effect.exit(p.send(Undo.Message.undo() as never)), (exit) => Effect.map(p.model, (model) => [exit, model] as const))))
      if (Exit.isFailure(exit[0])) { refused++; expect([inside(from), inside(to)]).toEqual([true, false]) }
      else expect(exit[1].notes.map((note) => note.archived)).toEqual([false, false])
    }
  }
  expect(refused).toBe(144)
}))
