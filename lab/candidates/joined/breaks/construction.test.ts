/**
 * The counterexamples of the checker of construction, on the joined kernel. The letter and number are the checker's own.
 * CLOSED: the test shows that the failure is gone. OPEN: the test passes while the failure is there. HOLDS: it never failed.
 */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import * as Every from "../lib/Every.ts"
import * as Sequence from "../lib/Sequence.ts"
import { all, Command, cutOpen, folder, looking, none, one, opening, P, plain, Program, rows, State, Step, Texts, undo, Undo, undoable, until, Zero } from "./kit.ts"

describe("identity is the name alone", () => {
  const names = Array.from({ length: 6 }, (_, i) => `s${i}`)
  const routes: ReadonlyArray<(name: string) => Effect.Effect<State.State<ReadonlyArray<string>>, never, any>> = [
    (name) => State.make(name, Texts),
    (name) => Effect.suspend(() => State.make(name, Texts)),
    (name) => Effect.map(Effect.forEach([name], (n) => State.make(n, Texts)), (made) => made[0]!),
    (name) => Effect.gen(function*() { return yield* Effect.gen(function*() { return yield* State.make(name, Texts) }) }),
    (name) => State.make(["s", name.slice(1)].join(""), Texts)
  ]
  it("HOLDS: 40 drawn programs, any order and any route, each read what the others saved under the name", async () => {
    let seed = 7
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const dir = folder()
    for (let version = 0; version < 40; version++) {
      const order = names.map((name) => [random(), name] as const).sort((a, b) => a[0] - b[0]).map(([, name]) => name)
      const copy = await one(dir, P, P.toLayer(Effect.gen(function*() {
        const made = yield* Effect.forEach(order, (name) => Effect.map(routes[Math.floor(random() * routes.length)]!(name), (state) => [name, state] as const))
        yield* P.view("all", Effect.map(Effect.forEach(made, ([name, state]) => Effect.map(State.get(state), (texts) => `${name} ${texts}`)), (all) => all.sort()))
        return { ...none, save: ({ text }: { readonly text: string }) => Effect.forEach(made, ([name, state]) => State.update(state, (all) => [...all, `${name}:${text}`]), { discard: true }) }
      }) as any) as any)
      await copy.tell("save", { text: `v${version}` })
      expect(await all(copy)).toEqual(names.map((name) => `${name} ${Array.from({ length: version + 1 }, (_, v) => `${name}:v${v}`)}`))
      await copy.kill()
    }
  })
  it("HOLDS: a name made twice is refused, with equal and with different types, before a byte is written", async () => {
    for (const other of [Zero, Texts]) {
      const dir = folder()
      expect(await opening(dir, plain(State.make("texts", other as any)))).toEqual([`two states are named "texts"`])
      expect(rows(dir, "")).toEqual([])
    }
  })
})

describe("construction is early", () => {
  it("B1, B2 CLOSED: nothing can be read in construction, so nothing is read too early. It does not compile, and forced it is refused", async () => {
    // @ts-expect-error a state cannot be read while the program is constructed
    P.toLayer(Effect.gen(function*() { yield* State.get(yield* State.make("texts", Texts)); return { ...none, save: () => Effect.void } }))
    expect(await opening(folder(), plain(Effect.flatMap(State.make("x", Zero), State.get)))).toEqual([expect.stringMatching(/Service not found.*CurrentProcess/)])
  })
  it("B2 CLOSED: a first value that is not a constant is one value for good, from the first step that reads it", async () => {
    const Id = Program.make("p", { inputs: { look: {} }, replies: { look: Schema.String } })
    const layer = Id.toLayer(Effect.gen(function*() {
      const id = yield* State.make("install-id", { schema: Schema.String, defaultValue: () => crypto.randomUUID() as string })
      return Id.of({ look: () => State.get(id) })
    }))
    const dir = folder()
    const a = await one(dir, Id, layer)
    const first = await a.tell("look")
    expect(await a.tell("look")).toBe(first)
    await a.kill()
    expect(await (await one(dir, Id, layer)).tell("look")).toBe(first)
  })
  it("B3 CLOSED: a timer renamed with care keeps its time, since its time is in its request", async () => {
    let calls = 0
    const timer = (name: string, renamedFrom: ReadonlyArray<string> = []) => plain(Command.make(name, {
      payload: { at: Schema.Finite }, success: Schema.Void, start: { at: 0 }, renamedFrom,
      run: ({ at }) => Effect.andThen(Effect.sleep(Math.max(0, at - Date.now())), Effect.sync(() => void calls++)),
      onSuccess: () => Step.CurrentStep.use((step) => step.request(name, { at: Date.now() + 3_600_000 }))
    }))
    const dir = folder()
    const a = await one(dir, P, timer("scan"))
    await until(() => rows(dir, "steps/p").length === 3)
    await a.kill()
    const b = await one(dir, P, timer("look", ["scan"]))
    await b.tell("save", { text: "x" })
    expect([calls, (await b.run(b.p.requests)).map(({ command }) => command)]).toEqual([1, ["look"]])
  })
  it("B4 CLOSED: there is no step to take in construction, and construction that waits is refused at once", async () => {
    expect(await opening(folder(), plain(Effect.sleep("1 hour")))).toEqual([expect.stringMatching(/the construction of p waits/)])
  })
  it("B5 CLOSED: a new copy gets in beside a busy old one, within a few tries", async () => {
    const dir = folder()
    const old = await one(dir, P, plain())
    let busy = true
    let sent = 0
    const traffic = Promise.all(Array.from({ length: 4 }, async () => { while (busy) await old.tell("save", { text: `${sent++}` }).catch(() => (busy = false)) }))
    await until(() => sent > 50)
    let constructions = 0
    const from = performance.now()
    const next = await one(dir, P, plain(Effect.sync(() => void constructions++)))
    expect([constructions, performance.now() - from < 1000]).toEqual([1, true])
    busy = false
    await traffic
    expect(new Set(await all(next)).size).toBe((await all(next)).length)
  })
  it("B6 CLOSED: a state cannot be made in work left behind. Construction that leaves a fiber is refused", async () => {
    expect(await opening(folder(), plain(Effect.forkDetach(Effect.andThen(Effect.sleep("5 millis"), State.make("lazy", Zero)))))).toEqual([expect.stringMatching(/leaves work running/)])
  })
})

const Plain = Schema.Struct({ text: Schema.String })
const Colored = Schema.Struct({ text: Schema.String, color: Schema.optionalKey(Schema.String) })
const Items = Program.make("p", { inputs: { save: { text: Schema.String }, ...Undo.inputs }, events: Undo.events, views: { all: Schema.Json } })
const list = (item: Schema.Codec<any, any>, make: (text: string) => object, options: object = {}, name = "items"): any =>
  Items.toLayer(Effect.gen(function*() {
    const items = yield* State.make(name, { schema: Schema.Array(item), defaultValue: () => [], ...options })
    yield* Items.view("all", Effect.map(State.get(items), (all) => all as any))
    return Items.of({ save: ({ text }) => State.update(items, (all) => (text === "clear" ? [] : [...all, make(text)])), ...(yield* Undo.make()) })
  }))
const colored = list(Colored, (text) => ({ text, color: "red" }))
const uncolored = list(Plain, (text) => ({ text }))

describe("saved data meets new code", () => {
  it("U1 CLOSED: an undo that would bring back bytes this code cannot read says so, and the process lives on", async () => {
    const dir = folder()
    const a = await one(dir, Items, colored)
    await a.tell("save", { text: "milk" })
    await a.tell("save", { text: "clear" })
    await a.kill()
    const b = await one(dir, Items, uncolored)
    expect(await undo(dir, b)).toEqual({ cannotUndo: { of: "save", state: "items", reason: "unreadable" } })
    expect(await all(b)).toEqual([])
    await b.kill()
    expect(await opening(dir, uncolored, Items)).toBe("opened")
  })
  it("U2 HALF: a library can still write any state by its name, with `Step.apply`, but only what the state's schema can read", async () => {
    const dir = folder()
    const writes = (redo: unknown) => P.toLayer(Effect.gen(function*() {
      const texts = yield* State.make("texts", Texts)
      yield* P.view("all", State.get(texts))
      return { ...none, save: () => Effect.orDie(Step.apply([{ state: "texts", redo: { set: redo as any }, undo: { set: [] } }])) }
    }) as any) as any
    const a = await one(dir, P, writes(42))
    expect(String(await a.exit("save", { text: "" }))).toContain("unreadable")
    await a.kill()
    const b = await one(folder(), P, writes(["from a stranger"]))
    await b.tell("save", { text: "" })
    expect(await all(b)).toEqual(["from a stranger"])
  })
  it("U3 CLOSED: after a state is retired, undo says which act it cannot take back, and the next undo goes past it", async () => {
    const two = (keep: boolean): any => P.toLayer(Effect.gen(function*() {
      const texts = yield* State.make("texts", Texts)
      const tags = keep ? yield* State.make("tags", Texts) : undefined
      if (!keep) yield* State.retire("tags")
      yield* P.view("all", State.get(texts))
      return { save: ({ text }: any) => State.update(text.startsWith("#") && tags !== undefined ? tags : texts, (all) => [...all, text]), ...(yield* Undo.make()) }
    }) as any)
    const dir = folder()
    const a = await one(dir, P, two(true))
    await a.tell("save", { text: "milk" })
    await a.tell("save", { text: "#food" })
    await a.kill()
    const b = await one(dir, P, two(false))
    expect(await undo(dir, b)).toEqual({ cannotUndo: { of: "save", state: "tags", reason: "unknown" } })
    expect(await undo(dir, b)).toEqual({ undone: { of: "save" } })
    expect(await all(b)).toEqual([])
  })
  it("U4b CLOSED: a union with the old shape first keeps the field of a note that a write did not touch", async () => {
    const dir = folder()
    const New = Schema.Struct({ text: Schema.String, color: Schema.String })
    const a = await one(dir, Items, list(New, (text) => ({ text, color: "red" })))
    await a.tell("save", { text: "milk" })
    await a.kill()
    const b = await one(dir, Items, list(Schema.Union([Plain, New]), (text) => ({ text })))
    await b.tell("save", { text: "bread" })
    expect(await all(b)).toEqual([{ text: "milk", color: "red" }, { text: "bread" }])
  })
  it("U5 OPEN: a schema that recovers from what it cannot read passes the check, and the next write replaces the data", async () => {
    const dir = folder()
    const a = await one(dir, P, plain())
    await a.tell("save", { text: "milk" })
    await a.kill()
    const lenient = P.toLayer(Effect.gen(function*() {
      const n = yield* State.make("texts", { schema: Schema.Array(Schema.Int).pipe(Schema.catchDecoding(() => Effect.succeedSome([]))) as any, defaultValue: () => [] })
      yield* P.view("all", Effect.succeed([]))
      return { ...none, save: () => State.update(n, (all: any) => [...all, 1]) }
    }) as any) as any
    const b = await one(dir, P, lenient)
    await b.tell("save", { text: "" })
    await b.kill()
    expect(await opening(dir, plain())).toEqual([expect.stringMatching(/does not fit/)])
  })
  it("U6 HALF: new code that was opened and did nothing does not lock the old code out. Once it has saved a new state, it does", async () => {
    for (const next of [plain(State.make("tags", Texts)), undoable()]) {
      const dir = folder()
      const a = await one(dir, P, plain())
      await a.tell("save", { text: "milk" })
      await a.kill()
      expect(await opening(dir, next)).toBe("opened")
      expect(await opening(dir, plain())).toBe("opened")
    }
    const dir = folder()
    const b = await one(dir, P, undoable())
    await b.tell("save", { text: "milk" })
    await b.kill()
    expect(await opening(dir, plain())).toEqual([expect.stringMatching(/^Undo.make\(\) is not here.*State.retire\("undo"\)/)])
  })
  it("U7 CLOSED: a flag turned off while a process runs does not end it, since it is constructed once. The next open is refused", async () => {
    let flag = true
    const layer = P.toLayer(Effect.gen(function*() {
      const texts = yield* State.make("texts", Texts)
      const beta = flag ? yield* State.make("beta", Zero) : undefined
      yield* P.view("all", State.get(texts))
      return { ...none, save: ({ text }: any) => Effect.andThen(beta ? State.set(beta, 1) : Effect.void, State.update(texts, (all) => [...all, text])) }
    }) as any) as any
    const dir = folder()
    const copy = await one(dir, P, layer, { settings: { recheck: "10 millis" } })
    await copy.tell("save", { text: "a" })
    flag = false
    copy.disk.failAt(1)
    await copy.exit("save", { text: "lost" })
    await copy.tell("save", { text: "b" })
    expect(await all(copy)).toContain("b")
    await copy.kill()
    expect(await opening(dir, layer)).toEqual([expect.stringMatching(/"beta"/)])
  })
  it("HOLDS: a flag that makes the state on one side and retires it on the other opens both ways and keeps the value", async () => {
    const dir = folder()
    for (const on of [false, true, false, true]) expect(await opening(dir, plain(on ? State.make("beta", Texts) : State.retire("beta")))).toBe("opened")
  })
  it("U8 CLOSED: a rename has a way back, by a rename to the first name, and undo goes through both", async () => {
    const dir = folder()
    const a = await one(dir, P, undoable())
    await a.tell("save", { text: "milk" })
    await a.kill()
    const b = await one(dir, P, undoable(undefined, "cards", { renamedFrom: ["texts"] }))
    await b.tell("save", { text: "bread" })
    await b.kill()
    expect(await opening(dir, undoable())).toEqual([`"texts" is an old name of "cards", so no other state can have it`, expect.stringMatching(/^no state is named "cards", and one is saved \(its old names: texts\)/)])
    const c = await one(dir, P, undoable(undefined, "texts", { renamedFrom: ["cards"] }))
    expect(await all(c)).toEqual(["milk", "bread"])
    await undo(dir, c)
    await undo(dir, c)
    expect(await all(c)).toEqual([])
    await c.kill()
    expect(await opening(dir, undoable())).toBe("opened")
  })
  it("U9 CLOSED: undo taken out and put back does not take away what was done meanwhile", async () => {
    const Draft = Program.make("p", { inputs: { save: { text: Schema.String }, ...Undo.inputs }, events: Undo.events, views: { all: Schema.String } })
    const draft = (undoing: boolean): any => Draft.toLayer(Effect.gen(function*() {
      const text = yield* State.make("draft", { schema: Schema.String, defaultValue: () => "" })
      yield* Draft.view("all", State.get(text))
      const save = { save: ({ text: next }: any) => State.set(text, next) }
      if (undoing) return { ...save, ...(yield* Undo.make()) }
      yield* State.retire("undo/history")
      return { ...save, ...none }
    }) as any)
    const dir = folder()
    const a = await one(dir, Draft, draft(true))
    await a.tell("save", { text: "first" })
    await a.kill()
    const b = await one(dir, Draft, draft(false))
    await b.tell("save", { text: "a day of work" })
    await b.kill()
    const c = await one(dir, Draft, draft(true))
    expect(await undo(dir, c)).toEqual({ cannotUndo: { of: "save", state: "draft", reason: "moved" } })
    expect(await all(c)).toBe("a day of work")
  })
  it("U10 CLOSED: an accepted input that new code cannot read stops the start, and the old code still does it", async () => {
    const dir = folder()
    const a = await one(dir, P, plain())
    a.disk.killAt(2) // the input is kept, its step is not
    void a.exit("save", { text: "milk" }).catch(() => undefined)
    await a.disk.died
    await a.kill()
    const Next = Program.make("p", { inputs: { save: { text: Schema.String, list: Schema.String } } })
    const next = Next.toLayer(Effect.as(State.make("texts", Texts), Next.of({ save: () => Effect.void })))
    expect(await opening(dir, next, Next)).toEqual([expect.stringMatching(/^a message "save" waits, and this code cannot read it/)])
    const old = await one(dir, P, plain())
    await until(async () => (await all(old)).length === 1)
  })
  it("HOLDS: a rename and a new shape in one release, with undo over the change and redo after a reopen", async () => {
    const dir = folder()
    const a = await one(dir, Items, uncolored)
    for (const text of ["milk", "bread"]) await a.tell("save", { text })
    await a.kill()
    const Both = Schema.Struct({ text: Schema.String, color: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("none"))) })
    const next = list(Both as any, (text) => ({ text, color: "red" }), { renamedFrom: ["items"] }, "cards")
    const b = await one(dir, Items, next)
    await b.tell("save", { text: "eggs" })
    for (const n of [2, 1, 0]) { await undo(dir, b); expect((await all(b)).length).toBe(n) }
    await b.kill()
    const c = await one(dir, Items, next)
    for (const n of [1, 2, 3]) { await undo(dir, c, "redo"); expect((await all(c)).length).toBe(n) }
  })
})

describe("families and libraries", () => {
  const lists = (key: (word: string) => readonly [string, ...Array<string>], name = "list", more: Effect.Effect<unknown, never, any> = Effect.void, options = {}): any =>
    P.toLayer(Effect.gen(function*() {
      yield* more
      const list = yield* State.family(name, { ...Texts, ...options })
      yield* P.view("all", State.get(list(...key("shop"))))
      return { ...none, save: ({ text }: any) => State.update(list(...key(text.split(":")[0]!)), (all) => [...all, text]) }
    }) as any)
  it("F1 OPEN: new code that builds its keys another way reads every member as fresh, and nothing says so", async () => {
    const dir = folder()
    const a = await one(dir, P, lists((word) => [word]))
    await a.tell("save", { text: "shop:milk" })
    await a.kill()
    expect(await all(await one(dir, P, lists((word) => [`v2:${word}`])))).toEqual([])
  })
  it("F2 CLOSED: a key of several parts is not joined by hand, so two keys cannot meet", async () => {
    const layer = P.toLayer(Effect.gen(function*() {
      const room = yield* State.family("room", Texts)
      yield* P.view("all", State.get(room("a", "b/c")))
      return { ...none, save: () => Effect.andThen(State.set(room("a/b", "c"), ["private"]), State.set(room("", "a"), ["x"])) }
    }) as any) as any
    const copy = await one(folder(), P, layer)
    await copy.tell("save", { text: "" })
    expect(await all(copy)).toEqual([])
  })
  it("F3 CLOSED: a family is retired by its name, and renamed by its name", async () => {
    const dir = folder()
    const a = await one(dir, P, lists((word) => [word]))
    for (const word of ["shop", "work"]) await a.tell("save", { text: `${word}:x` })
    await a.kill()
    expect(await opening(dir, plain(State.retire("list")))).toBe("opened")
    expect(await all(await one(dir, P, lists((word) => [word], "topic", undefined, { renamedFrom: ["list"] })))).toEqual(["shop:x"])
  })
  it("L1 CLOSED: two libraries that use a third in private are parted by the program, with a prefix", async () => {
    const [Invoices, Tickets] = [{ make: () => Sequence.make("ids") }, { make: () => Sequence.make("ids") }]
    expect(await opening(folder(), plain(Effect.andThen(Invoices.make(), Tickets.make())))).toEqual([expect.stringMatching(/two libraries keep "ids\/next", and one is Sequence.make\("ids"\).*State.within/)])
    expect(await opening(folder(), plain(Effect.andThen(State.within("invoices", Invoices.make()), State.within("tickets", Tickets.make()))))).toBe("opened")
  })
  it("L2 HOLDS: a library that renames its own state carries the old name inside, and the program says nothing", async () => {
    const lib = (name: string, renamedFrom: ReadonlyArray<string> = []): any => P.toLayer(Effect.gen(function*() {
      const n = yield* State.make(name, { ...Zero, renamedFrom })
      yield* P.view("all", Effect.map(State.get(n), (n) => [String(n)]))
      return { ...none, save: () => State.update(n, (n) => n + 1) }
    }) as any)
    const dir = folder()
    const a = await one(dir, P, lib("count"))
    await a.tell("save", { text: "" })
    await a.kill()
    expect(await opening(dir, lib("total"))).toEqual([expect.stringMatching(/no state is named "count"/)])
    expect(await all(await one(dir, P, lib("total", ["count"])))).toEqual(["1"])
  })
  it("L3 OPEN: a state that was saved and is made only sometimes is refused at a start that does not make it", async () => {
    const cache = (used: boolean): any => P.toLayer(Effect.gen(function*() {
      const texts = yield* State.make("texts", Texts)
      const entries = used ? yield* State.make("cache", Texts) : undefined
      yield* P.view("all", State.get(texts))
      return { ...none, save: ({ text }: any) => (entries ? State.set(entries, [text]) : Effect.void) }
    }) as any)
    const dir = folder()
    const a = await one(dir, P, cache(true))
    await a.tell("save", { text: "" })
    await a.kill()
    expect(await opening(dir, cache(false))).toEqual([expect.stringMatching(/no state is named "cache"/)])
  })
  it("M1 CLOSED: a library that looks at every step makes its private state like any other, and the host can add it", async () => {
    const count = Effect.gen(function*() {
      const steps = yield* State.make("count/steps", { ...Zero, reversible: false })
      yield* Step.after("count", () => State.update(steps, (n) => n + 1))
    })
    const dir = folder()
    const copy = await one(dir, P, plain(), { with: count })
    for (const text of ["a", "b"]) await copy.tell("save", { text })
    expect(rows(dir, "steps/p").at(-1)!.body.changes).toContainEqual({ state: "count/steps", patch: { set: 2 } })
  })
  it("O1 CLOSED: two views with one name are refused, and so is a declared view that nobody gives", async () => {
    expect(await opening(folder(), plain(P.view("all", Effect.succeed([]))))).toEqual([`two views are named "all"`])
    expect(await opening(folder(), P.toLayer({ ...none, save: () => Effect.void }))).toEqual([expect.stringMatching(/the view "all" is declared/)])
  })
})

describe("the open in two parts", () => {
  const cards = undoable(State.make("tags", Zero), "cards", { renamedFrom: ["texts"] })
  it.each([1_000_000, 50])("HOLDS: a stop at every statement of an open that renames leaves the old process or the new one, whole (snapshot over %i characters)", async (snapshot) => {
    let [old, renamed] = [0, 0]
    for (let n = 1, opened = false; !opened; n++) {
      const dir = folder()
      const a = await one(dir, P, undoable(), { settings: { snapshot } })
      for (const text of ["milk", "bread", "eggs"]) await a.tell("save", { text })
      await a.kill()
      opened = await cutOpen(dir, cards, n, { snapshot })
      const oldOpens = (await looking(dir, undoable())).problems.length === 0
      oldOpens ? old++ : renamed++
      const next = await one(dir, P, oldOpens ? undoable() : cards)
      expect(await all(next)).toEqual(["milk", "bread", "eggs"])
      await undo(dir, next)
      expect(await all(next)).toEqual(["milk", "bread"])
      await next.kill()
      if (n > 400) throw new Error("the open never ended")
    }
    expect([old > 5, renamed > 0]).toEqual([true, true])
  }, 60_000)
  it("A LOOK: says what an open would do, writes nothing, asks nothing outside, and leaves a running copy alone", async () => {
    const dir = folder()
    const old = await one(dir, P, undoable())
    await old.tell("save", { text: "milk" })
    const before = rows(dir, "")
    let calls = 0
    const timer = Every.make("scan", "1 hour", Effect.sync(() => void calls++))
    expect(await looking(dir, undoable(timer, "cards", { renamedFrom: ["texts"] }))).toEqual({
      problems: [], unsaved: [], changes: [{ state: "texts", patch: { unset: true } }, { state: "cards", patch: { set: ["milk"] } }]
    })
    expect(await looking(dir, undoable(State.make("tags", Texts)))).toMatchObject({ problems: [], unsaved: ["tags"] })
    expect(await looking(dir, plain())).toMatchObject({ problems: [expect.stringMatching(/Undo.make\(\) is not here/)] })
    expect([rows(dir, ""), calls]).toEqual([before, 0])
    await old.tell("save", { text: "bread" })
    expect(await all(old)).toEqual(["milk", "bread"])
  })
  it("A REFUSED START leaves the running copy and its saved data as they were, whatever the refusal", async () => {
    const dir = folder()
    const running = await one(dir, P, undoable())
    await running.tell("save", { text: "milk" })
    const before = rows(dir, "")
    const refused: ReadonlyArray<readonly [string, any]> = [
      ["a state is gone", undoable(Effect.void, "cards")],
      ["two states of one name", undoable(State.make("texts", Zero))],
      ["the value does not fit", undoable(Effect.void, "texts", { schema: Schema.Array(Schema.Int) })],
      ["construction dies", undoable(Effect.die("a bug"))],
      ["construction waits", undoable(Effect.sleep(1))],
      ["construction leaves work", undoable(Effect.forkDetach(Effect.never))],
      ["a migration throws", undoable(Effect.void, "texts", { migrations: { 1: State.migration(Texts.schema, () => { throw new Error("a bug") }) } })]
    ]
    for (const [why, layer] of refused) {
      expect([why, await opening(dir, layer)]).not.toEqual([why, "opened"])
      expect([why, rows(dir, "")]).toEqual([why, before])
    }
    // The same copy goes on, and undo with it. After a stop, the same code opens the same data.
    await running.tell("save", { text: "bread" })
    await undo(dir, running)
    expect(await all(running)).toEqual(["milk"])
    await running.kill()
    expect(await all(await one(dir, P, undoable()))).toEqual(["milk"])
  })
  it("A DECLINED CHANGE: the look names the accepted message that the new code cannot read. Declined, the old code finishes that message", async () => {
    const dir = folder()
    const a = await one(dir, P, plain())
    a.disk.killAt(2) // the input is kept, its step is not
    void a.exit("save", { text: "milk" }).catch(() => undefined)
    await a.disk.died
    await a.kill()
    const Next = Program.make("p", { inputs: { save: { text: Schema.String, list: Schema.String } } })
    const next = Next.toLayer(Effect.as(State.make("texts", Texts), Next.of({ save: () => Effect.void })))
    const before = rows(dir, "")
    expect((await looking(dir, next, Next)).problems).toEqual([expect.stringMatching(/^a message "save" waits, and this code cannot read it/)])
    expect(rows(dir, "")).toEqual(before)
    for (let i = 0; i < 2; i++) {
      const old = await one(dir, P, plain())
      await until(async () => (await all(old)).length === 1)
      expect(await all(old)).toEqual(["milk"])
      await old.kill()
    }
  })
  it("HOLDS: two new copies that open at once over an old one: one owns the process in the end, and nothing is lost or doubled", async () => {
    for (let round = 0; round < 10; round++) {
      const dir = folder()
      const first = await one(dir, P, plain())
      await first.tell("save", { text: "0" }, "m0")
      const [b, c] = await Promise.all([one(dir, P, plain()), one(dir, P, plain())])
      await Promise.all([1, 2, 3, 4].map((n) => (n % 2 ? b : c)!.tell("save", { text: String(n) }, `m${n}`)))
      expect([...(await all(await one(dir, P, plain())))].sort()).toEqual(["0", "1", "2", "3", "4"])
    }
  })
})
