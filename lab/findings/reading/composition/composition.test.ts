/**
 * The same story in three prototypes and in the proposed API: save, save, undo, save. The third id must be 3, the trail
 * must keep all of it, and undo must not give back the limit. Then: what happens when the author forgets to name
 * the library states that undo must leave alone.
 */
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { KeyValueStore } from "effect/persistence"
import * as IdealKalfa from "../../../contenders/ideal/kalfa/index.ts"
import * as ServiceKalfa from "../../../contenders/service/kernel/index.ts"
import * as TxKalfa from "../../../contenders/tx/kernel/index.ts"
import { Journal, Process } from "../kalfa/index.ts"
import * as AuditLib from "../lib/Audit.ts"
import * as Ideal from "./ideal.ts"
import * as Mine from "./mine.ts"
import * as Service from "./service.ts"
import * as Tx from "./tx.ts"

interface Report {
  readonly ids: ReadonlyArray<number>
  readonly trail: number
  readonly fourth: string
}
const right: Report = { ids: [1, 2, 3], trail: 4, fourth: "RateLimited" }

const ideal = (keep?: ReadonlyArray<IdealKalfa.State.Any>) =>
  Effect.gen(function*() {
    const process = yield* IdealKalfa.Process.make(Ideal.Notes(keep), { id: "n" })
    const ids: Array<number> = []
    const save = Effect.map(process.send.save({ text: "x" }), (said) => void ids.push(...said.map((each) => each.id)))
    yield* save
    yield* save
    yield* process.send.undo({})
    yield* save
    const trail = (yield* process.query(Ideal.Audit.entries)).length
    const fourth = yield* Effect.match(save, { onFailure: (error) => error._tag, onSuccess: () => "saved" })
    return { ids: ids.slice(0, 3), trail, fourth }
  }).pipe(Effect.scoped, Effect.provide(IdealKalfa.Journal.layerMemory()))

const service = (except?: ReadonlyArray<ServiceKalfa.State.Any>) =>
  Effect.gen(function*() {
    const process = yield* ServiceKalfa.Process.make(Service.NotesLive(except), "n")
    const ids: Array<number> = []
    const save = Effect.map(process.call("save", { text: "x" }), (said) => {
      for (const each of said) if (each.name === "saved") ids.push(each.payload.id)
    })
    yield* save
    yield* save
    yield* process.call("undo", {})
    yield* save
    const trail = (yield* process.read(Service.audit.state)).length
    const fourth = yield* Effect.match(save, { onFailure: (error) => error._tag, onSuccess: () => "saved" })
    return { ids: ids.slice(0, 3), trail, fourth }
  }).pipe(Effect.scoped, Effect.provide(ServiceKalfa.Store.layerMemory(ServiceKalfa.Store.makeDisk())))

const tx = (except?: ReadonlyArray<TxKalfa.Cell.ReadOnly<any>>) =>
  Effect.gen(function*() {
    const process = yield* TxKalfa.Process.open(Tx.Notes(except), "n")
    const save = process.send("save", { text: "x" })
    yield* save
    yield* save
    yield* process.send("undo", {})
    yield* save
    const ids = (yield* process.events).flatMap((event: any) => (event._tag === "saved" ? [event.id as number] : []))
    const trail = (yield* process.transact(TxKalfa.Cell.get(Tx.audit.cell))).length
    const fourth = yield* Effect.match(save, { onFailure: (error: any) => error._tag as string, onSuccess: () => "saved" })
    return { ids, trail, fourth }
  }).pipe(Effect.scoped, Effect.provide(KeyValueStore.layerMemory))

const mine = Effect.gen(function*() {
  const process = yield* Process.make(Mine.Notes, { id: "n" })
  const ids: Array<number> = []
  const save = Effect.map(process.send("save", { text: "x" }), (events) => {
    for (const event of events) if (event._tag === "saved") ids.push(event.id)
  })
  yield* save
  yield* save
  yield* process.send("undo", {})
  yield* save
  const trail = (yield* process.query(AuditLib.entries)).length
  const fourth = yield* Effect.match(save, { onFailure: (error) => error._tag, onSuccess: () => "saved" })
  return { ids: ids.slice(0, 3), trail, fourth }
}).pipe(Effect.scoped, Effect.provide(Mine.NotesLayer), Effect.provide(Journal.layerMemory))

describe("four libraries on one program", () => {
  it.effect("ideal: right, when the program names what undo must keep", () =>
    Effect.gen(function*() {
      assert.deepStrictEqual(yield* ideal(), right)
    }))
  it.effect("service: right, when the program names what undo must keep", () =>
    Effect.gen(function*() {
      assert.deepStrictEqual(yield* service(), right)
    }))
  it.effect("tx: right, when the program names what undo must keep", () =>
    Effect.gen(function*() {
      assert.deepStrictEqual(yield* tx(), right)
    }))
  it.effect("the proposed API: right, and the program names nothing", () =>
    Effect.gen(function*() {
      assert.deepStrictEqual(yield* mine, right)
    }))
})

describe("the same, when the author forgets the list", () => {
  it.effect("ideal gives an id twice and lets a fourth message through", () =>
    Effect.gen(function*() {
      assert.deepStrictEqual(yield* ideal([]), { ids: [1, 2, 2], trail: 4, fourth: "saved" })
    }))
  it.effect("service gives an id twice and lets a fourth message through", () =>
    Effect.gen(function*() {
      const report = yield* service([])
      assert.deepStrictEqual({ ids: report.ids, fourth: report.fourth }, { ids: [1, 2, 2], fourth: "saved" })
    }))
  it.effect("tx gives an id twice", () =>
    Effect.gen(function*() {
      const report = yield* tx([])
      assert.deepStrictEqual({ ids: report.ids, fourth: report.fourth }, { ids: [1, 2, 2], fourth: "RateLimited" })
    }))
})
