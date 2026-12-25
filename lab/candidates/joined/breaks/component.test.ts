/**
 * The counterexamples of the checker of `component`, on the joined kernel. The letter and number are the checker's own. Those
 * that need one model, a wrapper around a program or upstream's `Command` cannot be written here: the report says which.
 */
import { join } from "node:path"
import { Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import * as Audit from "../lib/Audit.ts"
import * as Every from "../lib/Every.ts"
import * as Permission from "../lib/Permission.ts"
import * as RateLimit from "../lib/RateLimit.ts"
import { all, asked, Command, folder, gate, none, one, opening, P, plain, Program, quiet, rows, said, sleep, State, Step, Texts, undo, Undo, undoable, until, view, Zero } from "./kit.ts"

const Shop = Program.make("p", {
  inputs: { pay: {}, ...Undo.inputs },
  events: Undo.events,
  views: { all: Schema.String }
})
const Status = { schema: Schema.String, defaultValue: () => "open" }
/** Pays outside. Its state goes from open to paying to paid. */
const shop = (run: (payload: { readonly currency: string }, request: { readonly id: string }) => Effect.Effect<string>, currency = "EUR") =>
  Shop.toLayer(Effect.gen(function*() {
    const status = yield* State.make("status", Status)
    yield* Shop.view("all", State.get(status))
    const pay = yield* Command.make("pay", { payload: { currency: Schema.String }, success: Schema.String, run, onSuccess: () => State.set(status, "paid") })
    return Shop.of({ pay: () => Effect.andThen(State.set(status, "paying"), Command.request(pay, { currency })), ...(yield* Undo.make()) })
  }))

describe("outside work", () => {
  it("C2 CLOSED: a payment waits while the process restarts with another currency. It is made, as it was asked for", async () => {
    const dir = folder()
    const a = await one(dir, Shop, shop(() => Effect.never))
    await a.tell("pay")
    await a.kill()
    const made: Array<string> = []
    const b = await one(dir, Shop, shop(({ currency }) => Effect.sync(() => (made.push(currency), "ok")), "USD"))
    await quiet(dir, b)
    expect([made, await all(b)]).toEqual([["EUR"], "paid"])
  })
  it("C3 HALF: work that dies is put aside for the host to see. The program is not told", async () => {
    const dir = folder()
    const { Schedule } = await import("effect")
    const layer = Shop.toLayer(Effect.gen(function*() {
      const status = yield* State.make("status", Status)
      yield* Shop.view("all", State.get(status))
      const pay = yield* Command.make("pay", { payload: {}, success: Schema.String, retry: Schedule.recurs(1), run: () => Effect.die("a driver's bug"), onSuccess: () => State.set(status, "paid") })
      return Shop.of({ ...none, pay: () => Effect.andThen(State.set(status, "paying"), Command.request(pay, {})) })
    }))
    const p = await one(dir, Shop, layer)
    await p.tell("pay")
    await quiet(dir, p)
    expect([await all(p), (await asked(p))[0]!.stuck]).toEqual(["paying", "a driver's bug"])
  })
  it("C4 HALF: a copy that was replaced ends its outside work at once. Work that was on its way is still asked for twice, under one id", async () => {
    const dir = folder()
    const ids: Array<string> = []
    const door = gate()
    let finished = 0
    const layer = shop((_, { id }) => Effect.sync(() => void ids.push(id)).pipe(Effect.andThen(door.wait), Effect.andThen(Effect.sync(() => (finished++, "ok")))))
    const old = await one(dir, Shop, layer)
    await old.tell("pay")
    await until(() => ids.length === 1)
    const next = await one(dir, Shop, layer)
    await old.run(old.p.ended)
    await until(() => ids.length === 2)
    door.open()
    await quiet(dir, next)
    expect([new Set(ids).size, finished, await all(next)]).toEqual([1, 1, "paid"])
  })
  it("C5, C5b CLOSED: the newest open owns the process. An idle old copy ends itself, and gives no view of old state", async () => {
    const dir = folder()
    const old = await one(dir, P, plain())
    const next = await one(dir, P, plain())
    await expect(view(old)).rejects.toMatchObject({ _tag: "TakenOver" })
    await next.tell("save", { text: "a" })
    expect(await all(next)).toEqual(["a"])
  })
  it("C6 CLOSED: an answer whose step was refused is kept with its request. Once it is allowed it is taken, and the work is not done again", async () => {
    const dir = folder()
    let [paid, allowed] = [0, false]
    const guard = Permission.make("guard", ({ kind }) => (kind === "answer" && !allowed ? "not now" : undefined))
    const p = await one(dir, Shop, shop(() => Effect.sync(() => (paid++, "ok"))), { with: guard })
    await p.tell("pay")
    await quiet(dir, p)
    const [request] = await asked(p)
    expect([request!.stuck, await all(p)]).toEqual(["not now", "paying"])
    allowed = true
    await p.run(p.p.retry(request!.id))
    await until(async () => (await all(p)) === "paid")
    expect([paid, await asked(p)]).toEqual([1, []])
  })
  it("C7 CLOSED: a sender cannot pick an id that the kernel uses", async () => {
    const dir = folder()
    const p = await one(dir, Shop, shop(() => Effect.succeed("ok")))
    await p.tell("pay", {}, "answer:2.0")
    await p.tell("pay", {}, "start")
    await quiet(dir, p)
    expect([await all(p), rows(dir, "inbox/p").length]).toEqual(["paid", 4])
  })
  it("C9 CLOSED: a command waits over an upgrade that renames the input that asked for it. The process opens and pays", async () => {
    const dir = folder()
    const a = await one(dir, Shop, shop(() => Effect.never))
    await a.tell("pay")
    await a.kill()
    const Next = Program.make("p", { inputs: { settle: {}, ...Undo.inputs }, events: Undo.events, views: { all: Schema.String }, renamed: { pay: "settle" } })
    const layer = Next.toLayer(Effect.gen(function*() {
      const status = yield* State.make("status", Status)
      yield* Next.view("all", State.get(status))
      yield* Command.make("charge", { payload: { currency: Schema.String }, success: Schema.String, run: () => Effect.succeed("ok"), onSuccess: () => State.set(status, "paid"), renamedFrom: ["pay"] })
      return Next.of({ settle: () => Effect.die("this version checks more"), ...(yield* Undo.make()) })
    }))
    const b = await one(dir, Next, layer)
    await quiet(dir, b)
    expect(await all(b)).toBe("paid")
  })
  it("SIZE CLOSED: 100 waiting commands beside a large state are 100 small requests, not 100 copies of the state", async () => {
    const dir = folder()
    const Big = Program.make("p", { inputs: { fill: {}, ask: {} } })
    const layer = Big.toLayer(Effect.gen(function*() {
      const big = yield* State.make("big", Texts)
      const work = yield* Command.make("work", { payload: {}, success: Schema.Void, mode: "concurrent", run: () => Effect.never, onSuccess: () => Effect.void })
      return Big.of({ fill: () => State.set(big, Array.from({ length: 10_000 }, (_, i) => `a text of a usual length, one hundred and thirty characters or so, to make a state of more than a megabyte, number ${i}`)), ask: () => Command.request(work, {}) })
    }))
    const p = await one(dir, Big, layer, { settings: { snapshot: 1 } })
    await p.tell("fill")
    const before = rows(dir, "").reduce((sum, { size }) => sum + size, 0)
    for (let i = 0; i < 100; i++) await p.tell("ask")
    const [added, large] = [rows(dir, "").reduce((sum, { size }) => sum + size, 0) - before, before]
    process.stderr.write(`100 waiting commands beside ${(large / 1e6).toFixed(1)} MB wrote ${(added / 1e6).toFixed(2)} MB\n`)
    expect(added).toBeLessThan(2 * large)
  })
  it("T1 CLOSED: the clock is a year ahead once. When it is right again, timers and looks go on in time", async () => {
    const dir = folder()
    let [beats, looks] = [0, 0]
    const year = 365 * 86_400_000
    const layer = plain(Effect.andThen(
      Every.make("beat", "1 minute", Effect.sync(() => void beats++)),
      Every.look("look", { every: "1 minute", success: Schema.Int, run: Effect.sync(() => (looks++, 1)), onChange: () => Effect.void })
    ))
    const options = { extra: TestClock.layer(), settings: { recheck: "1000 days" } }
    const a = await one(dir, P, layer, options)
    await a.run(TestClock.setTime(year))
    await until(() => beats >= 1 && looks >= 1)
    await quietish(dir)
    await a.kill()
    const [b0, l0] = [beats, looks]
    const b = await one(dir, P, layer, options)
    await until(() => beats === b0 + 1 && looks === l0 + 1)
    for (let i = 2; i <= 3; i++) {
      await quietish(dir)
      await b.run(TestClock.adjust("1 minute"))
      await until(() => beats === b0 + i && looks === l0 + i)
    }
    await sleep(30)
    expect([beats - b0, looks - l0]).toEqual([3, 3])
  })
  const quietish = async (dir: string) => {
    await until(() => (rows(dir, "steps/p").at(-1)?.body.cursor ?? 0) >= rows(dir, "inbox/p").length)
    await sleep(30)
  }
})

describe("undo and outside work", () => {
  it("U2 CLOSED: one undo takes back the person's one act, its answer included, also after a restart", async () => {
    const dir = folder()
    const a = await one(dir, Shop, shop(() => Effect.succeed("ok")))
    await a.tell("pay")
    await quiet(dir, a)
    await a.kill()
    const b = await one(dir, Shop, shop(() => Effect.succeed("ok")))
    expect([await all(b), await undo(dir, b), await all(b)]).toEqual(["paid", { undone: { of: "pay" } }, "open"])
    expect([await undo(dir, b, "redo"), await all(b)]).toEqual([{ redone: { of: "pay" } }, "paid"])
  })
  it("U2b HALF: undo while the answer is on its way does not call the work off. The answer lands, and can be undone by itself", async () => {
    const door = gate()
    const dir = folder()
    const p = await one(dir, Shop, shop(() => Effect.as(door.wait, "ok")))
    await p.tell("pay")
    expect([await undo(dir, p), await all(p)]).toEqual([{ undone: { of: "pay" } }, "open"])
    door.open()
    await quiet(dir, p)
    expect(await all(p)).toBe("paid")
    expect([await undo(dir, p), await all(p)]).toEqual([{ undone: { of: "pay" } }, "open"])
  })
  it("U2c CLOSED: undo on a program like Watch does not take back what it told by itself", async () => {
    const dir = folder()
    const W = Program.make("p", { inputs: Undo.inputs, events: { changed: { text: Schema.String }, ...Undo.events } })
    const layer = W.toLayer(Effect.gen(function*() {
      const told = yield* State.make("told", Texts)
      yield* Every.look("look", { every: "1 day", success: Schema.String, run: Effect.succeed("a"), onChange: (text) => Effect.andThen(State.update(told, (all) => [...all, text]), W.emit("changed", { text })) })
      return W.of(yield* Undo.make())
    }))
    const p = await one(dir, W, layer)
    await until(() => said(dir).length === 1)
    expect(await undo(dir, p)).toEqual({ nothingToUndo: {} })
  })
  it("U3 CLOSED: libraries made in any order see the same step, and undo reaches the same acts", async () => {
    const parts = {
      undo: Undo.make(),
      audit: Audit.make("audit"),
      limit: RateLimit.steps("limit", { max: 100, per: "1 hour" })
    }
    const make = (order: ReadonlyArray<keyof typeof parts>): any => P.toLayer(Effect.gen(function*() {
      const made: any = {}
      for (const name of order) made[name] = yield* parts[name] as any
      const texts = yield* State.make("texts", Texts)
      yield* P.view("all", State.get(texts))
      return { save: ({ text }: any) => State.update(texts, (all) => [...all, text]), ...made.undo }
    }) as any)
    const orders = [["undo", "audit", "limit"], ["limit", "undo", "audit"], ["audit", "limit", "undo"]] as const
    for (const one_ of orders) for (const other of orders) {
      const dir = folder()
      const a = await one(dir, P, make(one_))
      await a.tell("save", { text: "a" })
      await a.tell("save", { text: "b" })
      await a.kill()
      const b = await one(dir, P, make(other))
      await undo(dir, b)
      await undo(dir, b)
      expect(await all(b)).toEqual([])
      expect(rows(dir, "steps/p").at(-1)!.body.changes.map((c: any) => c.state).sort()).toEqual(["audit/trail", "limit/window", "texts", "undo/history"])
      await b.kill()
    }
  })
  it("U4 CLOSED: an upgrade that adds a field and puts the newest first. Undo of an old change still finds its own item", async () => {
    const Item = Schema.Struct({ text: Schema.String, done: Schema.Boolean })
    const Pinned = Schema.Struct({ ...Item.fields, pinned: Schema.Boolean })
    const L = Program.make("p", { inputs: { save: { text: Schema.String }, finish: { text: Schema.String }, ...Undo.inputs }, events: Undo.events, views: { done: Schema.Json } })
    const make = (options: object, fresh: object = {}) => L.toLayer(Effect.gen(function*() {
      const items = yield* State.make("items", { schema: Schema.Array(Item), defaultValue: () => [], ...options })
      yield* L.view("done", Effect.map(State.get(items), (all) => all.map(({ done, text }) => (done ? text.toUpperCase() : text)).join("")))
      return L.of({
        save: ({ text }) => State.update(items, (all) => [...all, { text, done: false, ...fresh }]),
        finish: ({ text }) => State.update(items, (all) => all.map((item) => (item.text === text ? { ...item, done: true } : item))),
        ...(yield* Undo.make())
      })
    }))
    const run = async (saves: number, layer: any) => {
      const dir = folder()
      const a = await one(dir, L, make({}))
      for (const text of ["a", "b", "c"]) await a.tell("save", { text })
      for (const text of ["c", "a"]) await a.tell("finish", { text })
      await a.kill()
      const b = await one(dir, L, layer)
      for (let i = 0; i < saves; i++) await b.tell("save", { text: "d" })
      for (let i = 0; i < saves; i++) expect(await undo(dir, b)).toEqual({ undone: { of: "save" } })
      return [await undo(dir, b), await view(b, "done")]
    }
    // The checker's own recipe: a union of the new shape and the old one with a transform. A change is kept, and taken back, in saved form.
    const { SchemaTransformation } = await import("effect")
    const New = Schema.Array(Pinned)
    const turned = Schema.Union([New, Schema.Array(Item).pipe(Schema.decodeTo(New, SchemaTransformation.transform({
      decode: (old: ReadonlyArray<typeof Item.Type>): any => old.map((item) => ({ ...item, pinned: false })).reverse(),
      encode: (now: ReadonlyArray<typeof Pinned.Type>): any => [...now].reverse()
    }) as never))]) as any
    for (const saves of [0, 1, 2]) expect(await run(saves, make({ schema: turned }, { pinned: false }))).toEqual([{ undone: { of: "finish" } }, "Cba"])
    // As a migration, a change of the old version is refused, whatever it holds.
    const migrated = { schema: New, migrations: { 1: State.migration(Schema.Array(Item), (all) => all.map((item) => ({ ...item, pinned: false })).reverse()) } }
    expect(await run(1, make(migrated, { pinned: false }))).toEqual([{ cannotUndo: { of: "finish", state: "items", reason: "version" } }, "CbA"])
  })
})

describe("a wrapper", () => {
  it("L2, L3 CLOSED: a budget that refuses a step refuses the payment too, and undo cannot get round it", async () => {
    const dir = folder()
    let paid = 0
    const budget = RateLimit.steps("budget", { max: 1, per: "1 hour" })
    const p = await one(dir, Shop, shop(() => Effect.sync(() => (paid++, "ok"))), { with: budget })
    await p.tell("pay")
    expect(String(await p.exit("pay"))).toContain("too fast: budget")
    expect(String(await p.exit("undo"))).toContain("too fast: budget")
    await quiet(dir, p)
    expect([paid, await all(p)]).toEqual([1, "paid"])
  })
  it("holds: the program cannot catch a refusal, and a watcher cannot write what is not its own", async () => {
    let caught = 0
    const layer = P.toLayer(Effect.gen(function*() {
      const texts = yield* State.make("texts", Texts)
      yield* P.view("all", State.get(texts))
      return { ...none, save: ({ text }: any) => State.update(texts, (list) => [...list, text]).pipe(Effect.catchCause(() => Effect.sync(() => void caught++)), Effect.ensuring(Effect.void)) }
    }) as any) as any
    const p = await one(folder(), P, layer, { with: Permission.make("guard", () => "denied") })
    expect(String(await p.exit("save", { text: "a" }))).toContain("denied")
    expect([caught, await all(p)]).toEqual([0, []])
    const thief = plain(Effect.gen(function*() {
      const other = yield* State.make("other", Texts)
      yield* Step.after("thief", () => State.set(other, ["mine"]))
    }))
    const q = await one(folder(), P, thief)
    expect(String(await q.exit("save", { text: "a" }))).toMatch(/a watcher wrote "other", which is not its own/)
  })
})

describe("memory and disk", () => {
  it("M1, M2 CLOSED: a change in place throws, in lists, records and unions, also after a reopen, and a step that died left nothing in memory", async () => {
    const Deep = Schema.Struct({ list: Schema.mutable(Schema.Array(Schema.String)), map: Schema.Record(Schema.String, Schema.mutable(Schema.Array(Schema.Int))), either: Schema.Union([Schema.String, Schema.mutable(Schema.Array(Schema.Int))]) })
    const D = Program.make("p", { inputs: { spoil: { how: Schema.String }, look: {} }, replies: { look: Deep } })
    const fresh = () => ({ list: ["a"], map: { a: [1] }, either: [1] })
    const layer = D.toLayer(Effect.gen(function*() {
      const deep = yield* State.make("deep", { schema: Deep, defaultValue: fresh })
      return D.of({
        look: () => State.get(deep),
        spoil: ({ how }) => Effect.map(State.get(deep), (value) => void (how === "list" ? value.list.push("b") : how === "map" ? value.map["a"]!.push(2) : (value.either as Array<number>).push(2)))
      })
    }))
    const dir = folder()
    for (const how of ["list", "map", "either"]) {
      const p = await one(dir, D, layer)
      expect(await p.tell("look")).toEqual(fresh())
      expect(String(await p.exit("spoil", { how }))).toMatch(/not extensible|read only/)
      await p.kill()
      // The message that broke it waits, as it should: whoever can handle it opens the process. Here it is given up by hand.
      const { DatabaseSync } = await import("node:sqlite")
      const db = new DatabaseSync(join(dir, "ledger.db"))
      db.exec(`DELETE FROM ledger_entries WHERE stream = 'inbox/p' AND position = (SELECT max(position) FROM ledger_entries WHERE stream = 'inbox/p')`)
      db.close()
    }
  })
})

describe("upgrades", () => {
  it("E1, E2 CLOSED: see V8 and V9 in `record.test.ts`. E4 CLOSED: a program that gets another name opens its data", async () => {
    const dir = folder()
    const a = await one(dir, P, undoable())
    await a.tell("save", { text: "a" })
    await a.kill()
    const Q = (renamedFrom: ReadonlyArray<string>) => Program.make("q", { inputs: { save: { text: Schema.String }, ...Undo.inputs }, events: Undo.events, views: { all: Texts.schema }, renamedFrom })
    const layer = (program: ReturnType<typeof Q>) => program.toLayer(Effect.gen(function*() {
      const texts = yield* State.make("texts", Texts)
      yield* program.view("all", State.get(texts))
      return program.of({ save: ({ text }) => State.update(texts, (all) => [...all, text]), ...(yield* Undo.make()) })
    }))
    expect(await opening(dir, layer(Q([])), Q([]))).toEqual([`p is a process of "p", and not of "q"`])
    for (let i = 0; i < 2; i++) {
      const b = await one(dir, Q(["p"]), layer(Q(["p"])))
      expect(await all(b)).toEqual(["a"])
      await b.kill()
    }
  })
  it("E5 CLOSED: a handler that leaves out a field its schema knows as optional drops it, and the saved change says so: nothing is dropped by the kernel", async () => {
    const dir = folder()
    const Old = { schema: Schema.Struct({ n: Schema.Int, gone: Schema.String }), defaultValue: () => ({ n: 0, gone: "precious" }) }
    const New = { schema: Schema.Struct({ n: Schema.Int }), defaultValue: () => ({ n: 0 }) }
    const S = Program.make("p", { inputs: { set: { n: Schema.Int } } })
    const layer = (options: any) => S.toLayer(Effect.gen(function*() {
      const it = yield* State.make("it", options as typeof Old)
      return S.of({ set: ({ n }) => State.update(it, (value) => ({ ...value, n })) })
    }))
    const a = await one(dir, S, layer(Old))
    await a.tell("set", { n: 1 })
    await a.kill()
    expect(await opening(dir, layer(New), S)).toEqual([expect.stringMatching(/"it" does not fit its schema.*gone/)])
  })
})
void [Zero]
