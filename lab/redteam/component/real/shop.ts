/**
 * One operating system process with a shop on one SQLite file. `node shop.ts <file> <mode> <who>`
 *
 * - `pay`: sends `pay` once under one id, and waits. The host writes down each payment it is asked for, after 1.5 s.
 * - `hold`: opens, says `open`, and stays without writing. On a line of input it sends one `note` and says how it went.
 * - `once`: opens, sends one `note`, says how it went and leaves.
 */
import { appendFileSync } from "node:fs"
import { once } from "node:events"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Effect, Exit, Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Journal, Outside, Process } from "../../../candidates/component/kalfa/index.ts"

const [file, mode, who] = process.argv.slice(2) as [string, string, string]
const Message = UiSchema.TaggedEnum({ pay: {}, note: {}, paid: {} })
const Pay = Command.make("Pay", {}, () => Effect.gen(function*() {
  yield* Effect.sync(() => appendFileSync(`${file}.asked`, `${who}\n`))
  yield* Effect.sleep(1500)
  yield* Effect.sync(() => appendFileSync(`${file}.paid`, `${who}\n`))
  return Message.paid()
}))
const Shop = Component.define({ name: "Shop", model: Schema.Struct({ state: Schema.String, notes: Schema.Int }), message: Message }).logic({
  init: () => ({ state: "open", notes: 0 }),
  update: { pay: ($) => $.evolve({ state: "paying" }).run(Pay.make()), note: ($) => $.evolve({ notes: (n) => n + 1 }), paid: ($) => $.evolve({ state: "paid" }) }
})
const say = (line: string) => Effect.sync(() => console.log(line))
const body = Effect.gen(function*() {
  const shop = yield* Process.make(Shop, { id: "shop", outside: Outside.owned })
  yield* say("open")
  const note = Effect.flatMap(Effect.exit(shop.send(Message.note())), (exit) => say(Exit.isSuccess(exit) ? "saved" : "closed"))
  if (mode === "pay") { yield* shop.send(Message.pay(), { id: "p1" }); yield* say("asked"); yield* shop.idle; yield* say((yield* shop.model).state) }
  if (mode === "once") yield* note
  if (mode === "hold") { yield* Effect.promise(() => once(process.stdin, "data")); yield* note; yield* Effect.sleep(2000) }
})
Effect.runPromise(Effect.scoped(body).pipe(Effect.provide(Journal.layerSql.pipe(Layer.provide(SqliteClient.layer({ filename: file })))), Effect.orDie) as Effect.Effect<void>)
  .then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
