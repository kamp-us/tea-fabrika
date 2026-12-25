/**
 * The counterexamples of the checker of `record`, on the joined kernel. The letter and number are the checker's own.
 * CLOSED: the test shows that the failure is gone. HALF: part of it. OPEN: the test passes while the failure is there.
 */
import { writeFileSync, readFileSync, existsSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Context, Effect, Layer, Schedule, Schema } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import * as Every from "../lib/Every.ts"
import * as Permission from "../lib/Permission.ts"
import * as RateLimit from "../lib/RateLimit.ts"
import { all, asked, Command, Connection, folder, gate, none, one, opening, P, plain, Process, Program, quiet, rows, said, sleep, State, Step, Texts, undo, Undo, undoable, until, view, Zero } from "./kit.ts"

class No extends Schema.TaggedError<No>()("No", {}) {}
const soon = { retry: Schedule.recurs(2) } as const
/** A program with one text and one input `go { n }`, whatever a test needs of it. */
const Go = Program.make("p", {
  inputs: { go: { n: Schema.Int }, ...Undo.inputs },
  events: { said: { n: Schema.Int }, ...Undo.events },
  views: { all: Schema.Json },
  error: No
})
let shown = false
const showing = (all: Effect.Effect<any, never, any>) => Effect.andThen(Effect.sync(() => void (shown = true)), Go.view("all", all))
const go = (build: Effect.Effect<any, never, any>): any =>
  Go.toLayer(Effect.gen(function*() {
    shown = false
    const handlers = yield* build
    if (!shown) yield* showing(Effect.succeed(null))
    return { ...none, ...handlers }
  }) as any)
const show = (state: State.State<any>) => showing(State.get(state))

describe("what gets past `a step never waits`", () => {
  class Database extends Context.Service<Database, { readonly insert: (text: string) => Effect.Effect<void> }>()("test/Database") {}
  it("S1 HALF: a synchronous client of the host does not compile in a handler, nor in construction", () => {
    // @ts-expect-error a handler cannot name a service of the host
    P.toLayer({ ...none, save: ({ text }) => Database.use((db) => db.insert(text)) })
    // @ts-expect-error construction cannot take one either, to hand it to a handler
    P.toLayer(Effect.gen(function*() { const db = yield* Database; return { ...none, save: ({ text }: { readonly text: string }) => db.insert(text) } }))
    // Only a command's `run` can, and it becomes a requirement of the layer.
    const layer = P.toLayer(Effect.gen(function*() {
      const insert = yield* Command.make("insert", { payload: { text: Schema.String }, success: Schema.Void, run: ({ text }) => Database.use((db) => db.insert(text)), onSuccess: () => Effect.void })
      return P.of({ ...none, save: ({ text }) => Command.request(insert, { text }) })
    }))
    const needs: Layer.Layer<any, never, Database> = layer
    // @ts-expect-error the requirement is there
    const free: Layer.Layer<any> = layer
    void [needs, free]
  })
  it("S1 HALF: what is global gets through: a file written by a handler outlives the step that failed", async () => {
    const dir = folder()
    const file = join(dir, "note.txt")
    const copy = await one(dir, Go, go(Effect.succeed({ go: () => Effect.andThen(Effect.sync(() => writeFileSync(file, "x")), new No()) })))
    await copy.exit("go", { n: 1 })
    expect(existsSync(file) && readFileSync(file, "utf8")).toBe("x")
  })
  it("S2 CLOSED: a detached fiber is seen, interrupted, and its step is a defect", async () => {
    let mails = 0
    const mail = Effect.andThen(Effect.sleep("5 millis"), Effect.sync(() => void mails++))
    for (const fork of [Effect.forkDetach(mail), Effect.forkDetach(mail, { startImmediately: true })]) {
      const copy = await one(folder(), Go, go(Effect.succeed({ go: () => Effect.asVoid(fork) })))
      expect(String(await copy.exit("go", { n: 1 }))).toMatch(/leaves work running/)
    }
    await sleep(30)
    expect(mails).toBe(0)
  })
  it("S3 CLOSED: a repeat of a message does not run the handler: its id is in the inbox", async () => {
    let runs = 0
    const dir = folder()
    const layer = go(Effect.succeed({ go: () => Effect.sync(() => void runs++) }))
    const a = await one(dir, Go, layer)
    for (let i = 0; i < 3; i++) await a.tell("go", { n: 1 }, "m")
    await a.kill()
    await (await one(dir, Go, layer)).tell("go", { n: 1 }, "m")
    expect([runs, rows(dir, "inbox/p").length]).toEqual([1, 1])
  })
  it("S4 CLOSED: a copy that is behind cannot answer from old state, not with a refusal and not with a view", async () => {
    const dir = folder()
    const door = go(Effect.gen(function*() {
      const n = yield* State.make("n", Zero)
      yield* show(n)
      return { go: ({ n: by }: any) => by > 0 ? State.update(n, (n) => n + by) : Effect.flatMap(State.get(n), (n) => (n === 0 ? new No() : Effect.void)) }
    }))
    const two = await one(dir, Go, door)
    const a = await one(dir, Go, door)
    await a.tell("go", { n: 1 })
    expect(await two.exit("go", { n: 0 })).toMatchObject({ _tag: "Success" })
    const behind = await one(dir, Go, door, { id: "p" })
    const newest = await one(dir, Go, door)
    await newest.tell("go", { n: 1 })
    await expect(view(behind)).rejects.toMatchObject({ _tag: "TakenOver" })
  })
  it("S5 CLOSED: a watcher sees the first requests too, and can refuse them before anything runs", async () => {
    let ran = 0
    const seen: Array<string> = []
    const layer = go(Effect.gen(function*() {
      const wipe = yield* Command.make("wipe", { payload: {}, start: {}, success: Schema.Void, run: () => Effect.sync(() => void ran++), onSuccess: () => Effect.void })
      return { go: () => Command.request(wipe, {}) }
    }))
    const guard = Permission.make("guard", ({ kind, requests }) => (seen.push(`${kind} ${requests.length}`), requests.length > 0 ? "no outside work" : undefined))
    const p = await one(folder(), Go, layer, { with: guard })
    expect(String(await p.exit("go", { n: 1 }))).toContain("no outside work")
    expect([ran, seen]).toEqual([0, ["start 1", "input 1"]])
  })
  it("S6 CLOSED: a refused use that the program catches is not counted", async () => {
    const layer = go(Effect.gen(function*() {
      const limit = yield* RateLimit.make("l", { max: 1, per: "1 hour" })
      return { go: () => Effect.ignore(limit.take) }
    }))
    const dir = folder()
    const p = await one(dir, Go, layer)
    for (let n = 0; n < 5; n++) await p.tell("go", { n })
    expect(rows(dir, "steps/p").flatMap(({ body }) => body.changes).filter((c: any) => c.state === "l/window").length).toBe(1)
  })
})

describe("outside work", () => {
  it("C1 CLOSED: a request whose work always dies is put aside as stuck, the others go on, and it can be tried again or given up", async () => {
    const done: Array<number> = []
    let bug = true
    const layer = go(Effect.gen(function*() {
      const work = yield* Command.make("work", { payload: { n: Schema.Int }, success: Schema.Void, ...soon, onSuccess: () => Effect.void,
        run: ({ n }) => Effect.sync(() => { if (n === 1 && bug) throw new TypeError("a bug on this one"); done.push(n) }) })
      return { go: ({ n }: any) => Command.request(work, { n }) }
    }))
    const dir = folder()
    const p = await one(dir, Go, layer)
    for (const n of [1, 2, 3]) await p.tell("go", { n })
    await quiet(dir, p)
    const [stuck, ...rest] = await asked(p)
    expect([done, rest, stuck]).toMatchObject([[2, 3], [], { payload: { n: 1 }, stuck: expect.stringContaining("a bug on this one") }])
    bug = false
    await p.run(p.p.retry(stuck!.id))
    await quiet(dir, p)
    expect([done, await asked(p)]).toEqual([[2, 3, 1], []])
    bug = true
    await p.tell("go", { n: 1 })
    await quiet(dir, p)
    await p.run(p.p.abandon((await asked(p))[0]!.id))
    await until(async () => (await asked(p)).length === 0)
  })
  it("C2 CLOSED: a saved answer that new code cannot read stops the start, and the old code takes it", async () => {
    let calls = 0
    let broken = true
    const make = (success: Schema.Codec<any, any>) => go(Effect.gen(function*() {
      const got = yield* State.make("got", Texts)
      yield* show(got)
      const work = yield* Command.make("work", { payload: {}, success, run: () => Effect.sync(() => (calls++, "receipt")),
        onSuccess: (answer) => (broken ? Effect.die(new TypeError("a bug")) : State.update(got, (all) => [...all, answer])) })
      return { go: () => Command.request(work, {}) }
    }))
    const dir = folder()
    const a = await one(dir, Go, make(Schema.String))
    await a.tell("go", { n: 1 })
    expect(await a.run(a.p.ended)).toMatchObject({ _tag: "Stopped" })
    await a.kill()
    expect(await opening(dir, make(Schema.Struct({ receipt: Schema.String })), Go)).toEqual([expect.stringMatching(/an answer of "work" waits, and this code cannot read it/)])
    broken = false
    const b = await one(dir, Go, make(Schema.String))
    await quiet(dir, b)
    expect([calls, await all(b)]).toEqual([1, ["receipt"]])
  })

  /** Add to a list, and ask a slow service whose answer is added too. */
  const slow = (open: Effect.Effect<void>, title = false) => go(Effect.gen(function*() {
    const texts = yield* State.make("texts", Texts)
    yield* show(texts)
    const look = yield* Command.make("look", { payload: {}, success: Schema.String, run: () => Effect.as(open, "answer"), onSuccess: (text) => State.update(texts, (all) => (title ? all.with(0, text) : [...all, text])) })
    const add = (text: string) => State.update(texts, (all) => [...all, text])
    return { go: ({ n }: any) => (n === 0 ? Effect.andThen(Command.request(look, {}), add("asked")) : add(String(n))), ...(yield* Undo.make()) }
  }))
  it("C3 CLOSED: an answer that lands after its input was undone can be undone by itself, and then the input before it", async () => {
    const door = gate()
    const dir = folder()
    const p = await one(dir, Go, slow(door.wait))
    await p.tell("go", { n: 1 })
    await p.tell("go", { n: 0 })
    expect(await undo(dir, p)).toEqual({ undone: { of: "go" } })
    door.open()
    await quiet(dir, p)
    expect(await all(p)).toEqual(["1", "answer"])
    expect(await undo(dir, p)).toEqual({ undone: { of: "look" } })
    expect(await undo(dir, p)).toEqual({ undone: { of: "go" } })
    expect([await all(p), await undo(dir, p)]).toEqual([[], { nothingToUndo: {} }])
  })
  it("U1 CLOSED: an answer that lands on another place of the same value does not stand in the way. Undo takes the person's last act first", async () => {
    const door = gate()
    const Note = Schema.Struct({ text: Schema.String, title: Schema.String, archived: Schema.Boolean })
    const layer = go(Effect.gen(function*() {
      const notes = yield* State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })
      yield* show(notes)
      const title = yield* Command.make("title", { payload: {}, success: Schema.String, run: () => Effect.as(door.wait, "a title"), onSuccess: (title) => State.update(notes, (all) => all.map((note) => ({ ...note, title }))) })
      return {
        go: ({ n }: any) => n === 0
          ? Effect.andThen(State.update(notes, (all) => [...all, { text: "tea", title: "", archived: false }]), Command.request(title, {}))
          : State.update(notes, (all) => all.map((note) => ({ ...note, archived: true }))),
        ...(yield* Undo.make())
      }
    }))
    const dir = folder()
    const p = await one(dir, Go, layer)
    await p.tell("go", { n: 0 })
    await p.tell("go", { n: 1 })
    door.open()
    await quiet(dir, p)
    expect(await all(p)).toEqual([{ text: "tea", title: "a title", archived: true }])
    await undo(dir, p)
    expect(await all(p)).toEqual([{ text: "tea", title: "a title", archived: false }]) // the archive, and the title stays
    await undo(dir, p)
    expect(await all(p)).toEqual([]) // the save, and its title with it
    await undo(dir, p, "redo")
    await undo(dir, p, "redo")
    expect(await all(p)).toEqual([{ text: "tea", title: "a title", archived: true }])
  })
  it("U1 CLOSED: an answer that lands on the same place is taken back by itself first. No undo is ever stuck", async () => {
    const door = gate()
    const dir = folder()
    const p = await one(dir, Go, slow(door.wait))
    await p.tell("go", { n: 0 })
    await p.tell("go", { n: 1 })
    door.open()
    await quiet(dir, p)
    const seen = [await all(p)]
    for (let i = 0; i < 3; i++) { expect(await undo(dir, p)).toHaveProperty("undone"); seen.push(await all(p)) }
    expect(seen).toEqual([["asked", "1", "answer"], ["asked", "1"], ["asked"], []])
  })
  it("C4 CLOSED: at the edge of undo's memory, no undo takes back half of an act", async () => {
    const door = gate()
    const layer = go(Effect.gen(function*() {
      const [busy, got] = [yield* State.make("busy", Texts), yield* State.make("got", Texts)]
      yield* showing(Effect.all([State.get(busy), State.get(got)]))
      const look = yield* Command.make("look", { payload: {}, success: Schema.String, run: () => Effect.as(door.wait, "answer"), onSuccess: (text) => State.set(got, [text]) })
      return { go: ({ n }: any) => (n === 0 ? Effect.andThen(Command.request(look, {}), State.set(busy, ["yes"])) : State.set(busy, [String(n)])), ...(yield* Undo.make({ depth: 2 })) }
    }))
    const dir = folder()
    const p = await one(dir, Go, layer)
    for (const n of [0, 1, 2]) await p.tell("go", { n })
    door.open()
    await quiet(dir, p)
    for (let i = 0; i < 2; i++) await undo(dir, p)
    expect([await undo(dir, p), await all(p)]).toEqual([{ nothingToUndo: {} }, [["yes"], ["answer"]]])
  })
  it("U1 CLOSED: what the process did of its own to a list is not guessed around: an undo that could hit another item is refused, and says so", async () => {
    const Item = Schema.Struct({ text: Schema.String, done: Schema.Boolean })
    let look = 0
    const layer = go(Effect.gen(function*() {
      const items = yield* State.make("items", { schema: Schema.Array(Item), defaultValue: () => ["a", "b", "c", "d"].map((text) => ({ text, done: false })) })
      yield* show(items)
      yield* Every.look("drop", { every: "10 seconds", success: Schema.Int, run: Effect.sync(() => look), onChange: (n) => State.update(items, (all) => all.slice(n)) })
      const other = yield* State.make("other", Zero)
      return { go: ({ n }: any) => n < 0 ? State.set(other, n) : State.update(items, (all) => all.map((item, i) => (i >= n ? { ...item, done: true } : item))), ...(yield* Undo.make()) }
    }))
    const dir = folder()
    const p = await one(dir, Go, layer, { extra: TestClock.layer(), settings: { recheck: "1 day" } })
    await until(() => rows(dir, "steps/p").length >= 3)
    await p.tell("go", { n: -1 })
    await p.tell("go", { n: 2 }) // c and d are done
    look = 1
    await until(async () => { await p.run(TestClock.adjust("10 seconds")); await sleep(5); return (await all(p)).length === 3 }) // a is gone
    const before = await all(p)
    expect([await undo(dir, p), await all(p)]).toEqual([{ cannotUndo: { of: "go", state: "items", reason: "moved" } }, before])
    expect(await undo(dir, p)).toEqual({ undone: { of: "go" } }) // and the act before it, which touched something else
  })
  it("C5 CLOSED: a timer's steps take no room in undo's memory", async () => {
    const layer = go(Effect.gen(function*() {
      const texts = yield* State.make("texts", Texts)
      yield* show(texts)
      const beats = yield* State.make("beats", Zero)
      yield* Every.make("beat", "10 seconds", State.update(beats, (n) => n + 1))
      return { go: ({ n }: any) => State.set(texts, [String(n)]), ...(yield* Undo.make({ depth: 3 })) }
    }))
    const dir = folder()
    const p = await one(dir, Go, layer, { extra: TestClock.layer(), settings: { recheck: "1 day" } })
    await until(() => rows(dir, "steps/p").length >= 3)
    await p.tell("go", { n: 1 })
    const before = rows(dir, "steps/p").length
    for (let i = 1; i <= 10; i++) {
      await p.run(TestClock.adjust("10 seconds"))
      await until(() => rows(dir, "steps/p").length >= before + i)
    }
    expect([await undo(dir, p), await all(p)]).toEqual([{ undone: { of: "go" } }, []])
  })
  it("C6 HALF: a look that finds nothing new leaves nothing on record. A plain timer still costs two entries at each tick", async () => {
    let looks = 0
    const layer = (part: Effect.Effect<unknown, never, any>) => go(Effect.as(part, { go: () => Effect.void }))
    const idle = async (part: Effect.Effect<unknown, never, any>, ticks: number, over: (dir: string, i: number, before: number) => boolean) => {
      const dir = folder()
      const p = await one(dir, Go, layer(part), { extra: TestClock.layer(), settings: { recheck: "1 day" } })
      await until(() => rows(dir, "steps/p").length >= 3)
      const before = rows(dir, "")
      for (let i = 1; i <= ticks; i++) {
        await p.run(TestClock.adjust("10 seconds"))
        await until(() => over(dir, i, before.length))
      }
      const after = rows(dir, "").slice(before.length)
      return [after.length / ticks, Math.round(after.reduce((sum, { size }) => sum + size, 0) / ticks)]
    }
    const look = Every.look("look", { every: "10 seconds", success: Schema.Array(Schema.String), run: Effect.sync(() => (looks++, [])), onChange: () => Effect.void })
    expect(await idle(look, 20, (_, i) => looks > i)).toEqual([0, 0])
    const [entries, bytes] = await idle(Every.make("beat", "10 seconds", Effect.void), 20, (dir, i, before) => rows(dir, "").length >= before + 2 * i)
    process.stderr.write(`C6: a tick is ${entries} entries and ${bytes} bytes, ${((bytes! * 3_153_600) / 1e9).toFixed(2)} GB a year at 10 seconds\n`)
    expect(entries).toBe(2)
  })
  it("K1, K2: a waiting command runs after a restart with its old arguments and its old id. What `run` closes over is the new code's", async () => {
    const seen: Array<ReadonlyArray<unknown>> = []
    const make = (city: string, folder: string, answer: Effect.Effect<void>) => go(Effect.gen(function*() {
      const work = yield* Command.make("work", { payload: { city: Schema.String }, success: Schema.Void, run: ({ city }, { id }) => Effect.andThen(Effect.sync(() => void seen.push([city, folder, id])), answer), onSuccess: () => Effect.void })
      return { go: () => Command.request(work, { city }) }
    }))
    const dir = folder()
    const a = await one(dir, Go, make("Izmir", "src", Effect.never))
    await a.tell("go", { n: 1 })
    await until(() => seen.length === 1)
    await a.kill()
    await quiet(dir, await one(dir, Go, make("Van", "lib", Effect.void)))
    expect(seen).toEqual([["Izmir", "src", seen[0]![2]], ["Izmir", "lib", seen[0]![2]]])
  })
})

describe("what the checker only showed", () => {
  it("K3 CLOSED: a waiting command whose payload gained a field with no default stops the start, and says so. With a default it goes on", async () => {
    const seen: Array<unknown> = []
    const make = (payload: any, run: (payload: any) => Effect.Effect<void>) => go(Effect.gen(function*() {
      const work = yield* Command.make("work", { payload, success: Schema.Void, run, onSuccess: () => Effect.void })
      return { go: ({ n }: any) => Command.request(work, { n } as any) }
    }))
    const dir = folder()
    const a = await one(dir, Go, make({ n: Schema.Int }, () => Effect.never))
    await a.tell("go", { n: 1 })
    await a.kill()
    expect(await opening(dir, make({ n: Schema.Int, to: Schema.String }, () => Effect.void), Go)).toEqual([expect.stringMatching(/"work"/)])
    const to = Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("me")))
    await quiet(dir, await one(dir, Go, make({ n: Schema.Int, to }, (payload) => Effect.sync(() => void seen.push(payload)))))
    expect(seen).toEqual([{ n: 1, to: "me" }])
  })
  it("K4 CLOSED: one undo takes back an input with its answer, also when a later input stands between on another state", async () => {
    const layer = go(Effect.gen(function*() {
      const [a, b] = [yield* State.make("a", Texts), yield* State.make("b", Texts)]
      yield* showing(Effect.all([State.get(a), State.get(b)]))
      const work = yield* Command.make("work", { payload: {}, success: Schema.String, run: () => Effect.as(door.wait, "answer"), onSuccess: (text) => State.update(a, (all) => [...all, text]) })
      return { go: ({ n }: any) => (n === 0 ? Effect.andThen(State.set(a, ["asked"]), Command.request(work, {})) : State.set(b, ["other"])), ...(yield* Undo.make()) }
    }))
    const door = gate()
    const dir = folder()
    const p = await one(dir, Go, layer)
    for (const n of [0, 1]) await p.tell("go", { n })
    door.open()
    await quiet(dir, p)
    expect(await all(p)).toEqual([["asked", "answer"], ["other"]])
    const seen = []
    for (let i = 0; i < 2; i++) { await undo(dir, p); seen.push(await all(p)) }
    expect(seen).toEqual([[["asked", "answer"], []], [[], []]])
  })
  it("V6, V7 OPEN, the same hole as F1: the parts of a key in another order, or one part more, read every member as fresh", async () => {
    const make = (key: (n: number) => readonly [string, ...Array<string>]) => go(Effect.gen(function*() {
      const rooms = yield* State.family("rooms", Zero)
      yield* showing(State.get(rooms(...key(1))))
      return { go: ({ n }: any) => State.set(rooms(...key(1)), n) }
    }))
    const dir = folder()
    const a = await one(dir, Go, make((n) => ["house", String(n)]))
    await a.tell("go", { n: 7 })
    await a.kill()
    for (const key of [(n: number) => [String(n), "house"] as const, (n: number) => ["house", String(n), "new"] as const]) {
      const b = await one(dir, Go, make(key))
      expect(await all(b)).toBe(0)
      await b.kill()
    }
  })
  it("E3 CLOSED: the author says whether a new wire hears the past. L4 CLOSED: undo never gives a number of a Sequence twice, with no word from the author", async () => {
    const { Scope } = await import("effect")
    const Sequence = await import("../lib/Sequence.ts")
    const From = Program.make("from", { inputs: { say: {}, ...Undo.inputs }, events: { got: { n: Schema.Int }, ...Undo.events } })
    const To = Program.make("to", { inputs: { hear: { n: Schema.Int } } })
    const dir = folder()
    const a = await one(dir, From, From.toLayer(Effect.gen(function*() {
      const ids = yield* Sequence.make("ids")
      const last = yield* State.make("last", Zero)
      return From.of({ say: () => Effect.flatMap(ids.next, (n) => Effect.andThen(State.set(last, n), From.emit("got", { n }))), ...(yield* Undo.make()) })
    })), { id: "from" })
    await a.tell("say")
    await a.tell("undo")
    await a.tell("say")
    for (const since of ["now", "first"] as const) {
      const b = await one(dir, To, To.toLayer({ hear: () => Effect.void }), { id: since })
      await a.run(Effect.provideService(Connection.make("wire", { from: a.p, event: "got", to: b.p, input: "hear", since }), Scope.Scope, a.scope))
    }
    await a.tell("say")
    const heard = (id: string) => rows(dir, `inbox/${id}`).map(({ body }) => body.payload.n)
    await until(() => heard("now").length >= 1 && heard("first").length >= 3)
    expect([heard("now"), heard("first")]).toEqual([[3], [1, 2, 3]])
  })
})

describe("saved data meets new code", () => {
  const price = (options: object) => Program.make("p", { inputs: { put: { n: Schema.Int }, ...Undo.inputs }, events: Undo.events, views: { all: Schema.Int } }).toLayer(Effect.gen(function*() {
    const price = yield* State.make("price", { ...Zero, ...options })
    yield* Go.view("all", State.get(price) as any)
    return { put: ({ n }: any) => State.set(price, n), ...(yield* Undo.make()) }
  }) as any) as any
  const Price = Program.make("p", { inputs: { put: { n: Schema.Int }, ...Undo.inputs }, events: Undo.events, views: { all: Schema.Int } })
  it("V4, V4b CLOSED: a migration runs once for each process, over restarts, a rename and a lost snapshot. Old code is refused", async () => {
    const cents = { migrations: { 1: State.migration(Schema.Int, (euros) => euros * 100) } }
    const dir = folder()
    const settings = { snapshot: 10 }
    const a = await one(dir, Price, price({}), { settings })
    await a.tell("put", { n: 3 })
    await a.tell("put", { n: 5 })
    await a.kill()
    for (let i = 0; i < 3; i++) {
      const b = await one(dir, Price, price(cents), { settings })
      expect(await all(b)).toBe(500)
      if (i === 0) expect(await undo(dir, b)).toEqual({ cannotUndo: { of: "put", state: "price", reason: "version" } }) // 3 euros are not 3 cents
      await b.kill()
    }
    expect(await opening(dir, price({}), Price)).toEqual([expect.stringMatching(/is of version 1, and this code knows 0/)])
    const db = new DatabaseSync(join(dir, "ledger.db"))
    db.exec("DELETE FROM ledger_entries WHERE stream LIKE 'snapshots/%'")
    db.close()
    const mills = { migrations: { ...cents.migrations, 2: State.migration(Schema.Int, (cents) => cents * 10) } }
    expect(await all(await one(dir, Price, price(mills), { settings }))).toBe(5000)
  })
  it("V4 CLOSED: two versions at once, and a version whose migration was taken out of the code is refused, not guessed", async () => {
    const dir = folder()
    const a = await one(dir, Price, price({}))
    await a.tell("put", { n: 5 })
    await a.kill()
    const second = State.migration(Schema.Int, (cents) => cents * 10)
    expect(await opening(dir, price({ migrations: { 2: second } }), Price)).toEqual([expect.stringMatching(/no migration to 1/)])
    expect(await all(await one(dir, Price, price({ migrations: { 1: State.migration(Schema.Int, (euros) => euros * 100), 2: second } })))).toBe(5000)
  })
  it("V1, V2, V3 CLOSED: a renamed state, a snapshot, and the old name taken out of the code later: undo takes back whole acts", async () => {
    const make = (name: string, renamedFrom: ReadonlyArray<string>) => go(Effect.gen(function*() {
      const [a, b] = [yield* State.make(name, { ...Zero, renamedFrom }), yield* State.make("b", Zero)]
      yield* showing(Effect.all([State.get(a), State.get(b)]))
      return { go: ({ n }: any) => Effect.andThen(State.set(a, n), State.set(b, n)), ...(yield* Undo.make()) }
    }))
    for (const snapshot of [1_000_000, 1]) {
      const dir = folder()
      const settings = { snapshot }
      const v1 = await one(dir, Go, make("a", []), { settings })
      for (const n of [1, 2]) await v1.tell("go", { n })
      await v1.kill()
      const v2 = await one(dir, Go, make("title", ["a"]), { settings })
      await v2.tell("go", { n: 3 })
      await v2.kill()
      const v3 = await one(dir, Go, make("title", []), { settings })
      const seen = []
      for (let i = 0; i < 3; i++) { await undo(dir, v3); seen.push(await all(v3)) }
      expect(seen).toEqual([[2, 2], [1, 1], [0, 0]])
    }
  })
  it("V8 CLOSED: a sender's retry over an upgrade that added a field is a repeat, and another content under the id is a defect", async () => {
    const make = (fields: any) => Program.make("p", { inputs: { save: fields }, views: { all: Texts.schema } }) as any
    const layer = (program: any) => program.toLayer(Effect.gen(function*() {
      const texts = yield* State.make("texts", Texts)
      yield* program.view("all", State.get(texts))
      return { save: ({ text }: any) => State.update(texts, (all) => [...all, text]) }
    }))
    const [v1, v2] = [make({ text: Schema.String }), make({ text: Schema.String, pinned: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))) })]
    const dir = folder()
    const a = await one(dir, v1, layer(v1))
    await a.tell("save", { text: "tea" }, "m1")
    await a.kill()
    const b = await one(dir, v2, layer(v2))
    await b.tell("save", { text: "tea", pinned: false }, "m1")
    expect(await all(b)).toEqual(["tea"])
    await expect(b.tell("save", { text: "milk", pinned: false }, "m1")).rejects.toThrow(/sent before with another content/)
  })
  it("V9, V9b CLOSED: the event and the input of a running connection both get another name. It goes on where it was", async () => {
    const n = { n: Schema.Int }
    const sender = (event: string, renamed: object): any => {
      const program = Program.make("from", { inputs: { say: n }, events: { [event]: n }, renamed: renamed as any }) as any
      return [program, program.toLayer({ say: ({ n }: any) => program.emit(event, { n }) })]
    }
    const receiver = (input: string, renamed: object): any => {
      const program = Program.make("to", { inputs: { [input]: n }, views: { all: Schema.Array(Schema.Int) }, renamed: renamed as any }) as any
      return [program, program.toLayer(Effect.gen(function*() {
        const got = yield* State.make("got", { schema: Schema.Array(Schema.Int), defaultValue: () => [] })
        yield* program.view("all", State.get(got))
        return { [input]: ({ n }: any) => State.update(got, (all: any) => [...all, n]) }
      }))]
    }
    const dir = folder()
    const life = async ([From, from]: any, [To, to]: any, event: string, input: string, says: ReadonlyArray<number>, want: ReadonlyArray<number>) => {
      const a = await one(dir, From, from, { id: "from" })
      const b = await one(dir, To, to, { id: "to" })
      await a.run(Effect.provideService(Connection.make("wire", { from: a.p, event, to: b.p, input } as any) as any, (await import("effect")).Scope.Scope, a.scope) as any)
      for (const n of says) await a.tell("say", { n })
      await until(async () => (await all(b)).length >= want.length)
      await sleep(30)
      expect(await all(b)).toEqual(want)
      await a.kill()
      await b.kill()
    }
    await life(sender("said", {}), receiver("take", {}), "said", "take", [1, 2, 3], [1, 2, 3])
    await life(sender("spoke", { said: "spoke" }), receiver("accept", { take: "accept" }), "spoke", "accept", [4], [1, 2, 3, 4])
  })
  it("V10 CLOSED: a record with a part that this kernel does not know stops the start", async () => {
    const dir = folder()
    const a = await one(dir, P, plain())
    await a.tell("save", { text: "tea" })
    await a.kill()
    const db = new DatabaseSync(join(dir, "ledger.db"))
    db.exec(`UPDATE ledger_entries SET body = json_set(body, '$.sealedBy', 'a later kernel') WHERE stream = 'steps/p' AND type = 'step'`)
    db.close()
    expect(await opening(dir, plain())).toEqual([expect.stringMatching(/a record this code cannot read, at 2/)])
  })
  it("an event that today's program cannot read is shown as such, and the ones after it are read", async () => {
    const make = (fields: any) => Program.make("p", { inputs: { go: { n: Schema.Int } }, events: { said: fields } }) as any
    const [v1, v2] = [make({ n: Schema.Int }), make({ n: Schema.Int, why: Schema.String })]
    const dir = folder()
    const a = await one(dir, v1, v1.toLayer({ go: ({ n }: any) => v1.emit("said", { n }) }))
    await a.tell("go", { n: 1 })
    await a.kill()
    const b = await one(dir, v2, v2.toLayer({ go: ({ n }: any) => v2.emit("said", { n, why: "x" }) }))
    await b.tell("go", { n: 2 })
    const { Stream } = await import("effect")
    expect([...(await b.run(Stream.runCollect(Stream.take(b.p.events, 2)) as any) as any)].map(({ _tag }) => _tag)).toEqual(["Unreadable", "said"])
  })
})

describe("what grows, and what a message id means", () => {
  it("G1 CLOSED: a member that was removed is gone, from memory and from the snapshot", async () => {
    const layer = go(Effect.gen(function*() {
      const queue = yield* State.family("queue", { schema: Schema.String, defaultValue: () => "" })
      return { go: ({ n }: any) => (n > 0 ? State.set(queue(String(n)), "work") : State.remove(queue(String(-n)))) }
    }))
    const dir = folder()
    const p = await one(dir, Go, layer, { settings: { snapshot: 1 } })
    for (let n = 1; n <= 20; n++) { await p.tell("go", { n }); await p.tell("go", { n: -n }) }
    // A snapshot can be one step behind, so it may hold the last member, and none of the nineteen before it.
    expect(Object.keys(JSON.parse(rows(dir, "snapshots/p").at(-1)!.body.text).states).filter((name) => name !== "queue//20")).toEqual([])
  })
  it("G2 CLOSED: a connection whose event never came notes how far it read, and does not read the sender's whole journal at each start", async () => {
    const dir = folder()
    const [From, To] = [Program.make("from", { inputs: { say: { n: Schema.Int } }, events: { a: { n: Schema.Int }, b: { n: Schema.Int } } }), Program.make("to", { inputs: { two: { n: Schema.Int } } })]
    const a = await one(dir, From, From.toLayer({ say: ({ n }) => From.emit("a", { n }) }), { id: "from" })
    const b = await one(dir, To, To.toLayer({ two: () => Effect.void }), { id: "to" })
    const { Scope } = await import("effect")
    await a.run(Effect.provideService(Connection.make("wire", { from: a.p, event: "b", to: b.p as any, input: "two" } as any) as any, Scope.Scope, a.scope) as any)
    for (let n = 0; n < 200; n++) await a.tell("say", { n })
    await until(() => rows(dir, "connections/").at(-1)!.body.at > 130)
  })
  it("R1, R2 CLOSED: one id has one answer for good, a typed failure too. Whoever tries again on purpose sends another id", async () => {
    const layer = go(Effect.gen(function*() {
      const n = yield* State.make("n", Zero)
      yield* show(n)
      return { go: ({ n: by }: any) => by > 0 ? State.update(n, (n) => n + by) : Effect.flatMap(State.get(n), (now) => (now === 0 ? new No() : State.update(n, (n) => n + 10))) }
    }))
    const p = await one(folder(), Go, layer)
    expect(String(await p.exit("go", { n: 0 }, "m1"))).toContain("No")
    await p.tell("go", { n: 1 })
    expect(String(await p.exit("go", { n: 0 }, "m1"))).toContain("No")
    expect(await all(p)).toBe(1)
    await p.tell("go", { n: 0 }, "m2")
    expect(await all(p)).toBe(11)
  })
  it("holds: an accepted input is safe without its sender", async () => {
    const dir = folder()
    const a = await one(dir, P, undoable())
    a.disk.killAt(2)
    void a.post("save", { text: "tea" }).catch(() => undefined)
    await a.disk.died
    await a.kill()
    const b = await one(dir, P, undoable())
    await until(async () => (await all(b)).length === 1)
  })
})
void [Process, Step, said]
