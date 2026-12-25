/** The three refusals under change: old code, new code, old code. What passes in silence, and what is refused for nothing. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { all, folder, fresh, handlers, none, one, opening, P, plain, rows, State, Step, Texts, Undo, undoable, Zero } from "../kit.ts"

const Plain = Schema.Struct({ text: Schema.String })
const Colored = Schema.Struct({ text: Schema.String, color: Schema.optionalKey(Schema.String) })
/** Notes as records, with undo. A text "red ..." is saved with a color when the code knows colors. */
const list = (item: Schema.Codec<any, any>, make: (text: string) => object, options: State.Options = {}, name = "items"): any =>
  P.toLayer(Effect.gen(function*() {
    const items = yield* State.make(name, fresh(Schema.Array(item), []), options)
    const undo = yield* Undo.make()
    return undo.around({
      save: ({ text }: { readonly text: string }) => State.update(items, (all) => (text === "clear" ? [] : [...all, make(text)])),
      all: () => Effect.flatMap(State.get(items), (all) => P.emit("all", { texts: all.map((item: any) => JSON.stringify(item)) }))
    })
  }) as any)
const colored = list(Colored, (text) => ({ text, color: "red" }))
const uncolored = list(Plain, (text) => ({ text }))

describe("check 3 looks at the states, and not at what is saved inside them", () => {
  it("U1: the data fits, the start is allowed, and one undo brings back bytes the code cannot read. The process then never opens again", async () => {
    const dir = folder()
    const a = await one(dir, P, colored)
    await a.tell("save", { text: "milk" })
    await a.tell("save", { text: "clear" }) // no colored item is left, and undo's history holds one
    await a.kill()
    const b = await one(dir, P, uncolored)
    expect(await all(b)).toEqual([])
    expect(await b.tell("undo")).toMatchObject([{ _tag: "undone" }]) // it says it went well
    expect(String(await b.exit("all"))).toMatch(/Stopped/)
    await b.kill()
    expect(await opening(dir, uncolored)).toEqual([expect.stringMatching(/"items" does not fit its schema/)])
  })

  it("U2: any library can write any state with no handle and no check of its schema, so a handle is not the only way to a value", async () => {
    const dir = folder()
    const bad = P.toLayer(Effect.map(State.make("texts", Texts), (texts) => ({
      ...none, ...handlers(texts),
      save: () => Step.apply([{ state: "texts", redo: { set: 42 }, undo: { set: 0 }, from: 0, to: 0 }])
    })) as any) as any
    const a = await one(dir, P, bad)
    await a.tell("save", { text: "" })
    await a.kill()
    expect(await opening(dir, bad)).toEqual([expect.stringMatching(/"texts" does not fit its schema/)])
  })

  it("U3: after a state is retired, undo stops at the first step that touched it, for good", async () => {
    const two = (keep: boolean): any => P.toLayer(Effect.gen(function*() {
      const texts = yield* State.make("texts", Texts)
      const tags = keep ? yield* State.make("tags", Texts) : undefined
      if (!keep) yield* State.retire("tags")
      const undo = yield* Undo.make()
      return undo.around({
        ...handlers(texts),
        save: ({ text }: { readonly text: string }) => Effect.andThen(
          State.update(text.startsWith("#") && tags !== undefined ? tags : texts, (all) => [...all, text]), Effect.void)
      })
    }) as any)
    const dir = folder()
    const a = await one(dir, P, two(true))
    await a.tell("save", { text: "milk" })
    await a.tell("save", { text: "#food" })
    await a.kill()
    const b = await one(dir, P, two(false))
    for (let i = 0; i < 3; i++) expect(JSON.stringify(await b.exit("undo"))).toContain("unknown:tags")
    expect(await all(b)).toEqual(["milk"]) // and "milk" can never be undone
  })
})

describe("check 3, the case the report marks CANNOT", () => {
  it("U4: the strict read is right. It is the write that drops the field, since `encodeWith` is not strict", () => {
    const Union = Schema.toCodecJson(Schema.Union([Schema.Struct({ text: Schema.String }), Schema.Struct({ text: Schema.String, color: Schema.String })])) as Schema.Codec<any, any>
    const strict = { onExcessProperty: "error" } as const
    const read = Schema.decodeUnknownSync(Union)({ text: "milk", color: "red" }, strict)
    expect(read).toEqual({ text: "milk", color: "red" })
    expect(Schema.encodeUnknownSync(Union)(read)).toEqual({ text: "milk" })
    expect(Schema.encodeUnknownSync(Union)(read, strict)).toEqual({ text: "milk", color: "red" })
  })
  it("U5: a schema that recovers from what it cannot read passes the check, and the next write replaces the data", async () => {
    const dir = folder()
    const a = await one(dir, P, plain())
    await a.tell("save", { text: "milk" })
    await a.kill()
    const Lenient = fresh(Schema.Array(Schema.Int).pipe(Schema.catchDecoding(() => Effect.succeedSome([]))) as any, [])
    const lenient = P.toLayer(Effect.map(State.make("texts", Lenient as any), (n: any) => ({ ...none, all: () => Effect.void, save: () => State.update(n, (all: any) => [...all, 1]) })) as any) as any
    const b = await one(dir, P, lenient)
    await b.tell("save", { text: "" })
    await b.kill()
    expect(await opening(dir, plain())).toEqual([expect.stringMatching(/does not fit/)])
    expect(JSON.stringify(rows(dir, "steps/p").at(-1)!.body.changes)).not.toContain("milk")
  })
})

describe("check 2 refuses starts that would have been safe", () => {
  it("U6: new code that adds a state or a library, opened once and never used, locks the old code out: no way back from any release that adds one", async () => {
    for (const next of [plain(State.make("tags", Texts)), undoable()]) {
      const dir = folder()
      const a = await one(dir, P, plain())
      await a.tell("save", { text: "milk" })
      await a.kill()
      expect(await opening(dir, next)).toBe("opened")
      expect(await opening(dir, plain())).toEqual([expect.stringMatching(/no state is named/)])
    }
  })
  it("U7: a flag that is turned off while a process runs ends it at its next restart, whatever caused that", async () => {
    let flag = true
    const layer = P.toLayer(Effect.gen(function*() {
      const texts = yield* State.make("texts", Texts)
      if (flag) yield* State.make("beta", Zero)
      return { ...none, ...handlers(texts), undo: () => Effect.suspend(() => (flag ? Effect.void : flaky)) }
    }) as any) as any
    let once = true
    const flaky = Effect.suspend(() => (once ? ((once = false), Effect.die("one bad moment")) : Effect.void))
    const copy = await one(folder(), P, layer)
    flag = false
    expect(String(await copy.exit("undo"))).toMatch(/Stopped/)
    expect(await copy.run(copy.p.ended)).toMatchObject({ _tag: "Stopped", cause: { _tag: "NotOpened" } })
  })
  it("HOLDS: a flag that makes the state on one side and retires it on the other opens both ways and keeps the value", async () => {
    const flagged = (on: boolean) => plain(on ? State.make("beta", Texts) : State.retire("beta"))
    const dir = folder()
    for (const on of [false, true, false, true]) expect(await opening(dir, flagged(on))).toBe("opened")
  })
  it("U8: a rename has no way back at all: not by the old code, and not by a new rename to the first name", async () => {
    const named = (name: string, from: ReadonlyArray<string> = []): any =>
      P.toLayer(Effect.map(State.make(name, Texts, { renamedFrom: from }), (texts) => ({ ...handlers(texts), ...none })) as any)
    const dir = folder()
    expect(await opening(dir, named("notes"))).toBe("opened")
    expect(await opening(dir, named("cards", ["notes"]))).toBe("opened")
    expect(await opening(dir, named("notes", ["cards"]))).toEqual([`"notes" is an old name of "notes", so no other state can have it`])
  })
})

describe("a library taken out and put back", () => {
  it("U9: undo comes back with its old history, and takes away what was done while it was gone, saying it went well", async () => {
    const One = fresh(Schema.String, "")
    const draft = (undoing: boolean): any => P.toLayer(Effect.gen(function*() {
      const text = yield* State.make("draft", One)
      const own = {
        save: ({ text: next }: { readonly text: string }) => State.set(text, next),
        all: () => Effect.flatMap(State.get(text), (text) => P.emit("all", { texts: [text] }))
      }
      if (undoing) return (yield* Undo.make()).around(own)
      yield* State.retire("@kalfa/undo/stacks")
      return { ...own, ...none }
    }) as any)
    const dir = folder()
    const a = await one(dir, P, draft(true))
    await a.tell("save", { text: "first" })
    await a.kill()
    const b = await one(dir, P, draft(false))
    await b.tell("save", { text: "a day of work" })
    await b.kill()
    const c = await one(dir, P, draft(true))
    expect(await c.tell("undo")).toMatchObject([{ _tag: "undone" }])
    expect(await all(c)).toEqual([""])
    await c.tell("redo")
    expect(await all(c)).toEqual(["first"]) // the day of work is in neither direction
  })
})

describe("an accepted input meets new code", () => {
  it("U10: an input that new code cannot read is used up and dropped, where a state it cannot read stops the start", async () => {
    const dir = folder()
    const a = await one(dir, P, plain())
    a.disk.killAt(2) // the input is kept, its step is not
    void a.exit("save", { text: "milk" }).catch(() => undefined)
    await a.disk.died
    await a.kill()
    const Next = (await import("../kit.ts")).Program.make("p", { inputs: { save: { text: Schema.String, list: Schema.String }, all: {} }, events: P.events })
    const next = Next.toLayer(Effect.map(State.make("texts", Texts), (texts) => ({ all: () => Effect.void, save: () => State.update(texts, (all) => [...all, "new"]) })) as any) as any
    expect(await opening(dir, next, Next)).toBe("opened")
    expect(rows(dir, "steps/p").at(-1)).toMatchObject({ type: "refused", body: { reason: "misfit" } })
    const old = await one(dir, P, plain())
    expect(await all(old)).toEqual([]) // the old code would have saved it
  })
})

describe("a rename and a new shape in one release", () => {
  it("HOLDS: the value, undo over the change and redo, also after a reopen", async () => {
    const dir = folder()
    const a = await one(dir, P, uncolored)
    for (const text of ["milk", "bread"]) await a.tell("save", { text })
    await a.kill()
    const Both = Schema.Struct({ text: Schema.String, color: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("none"))) })
    const next = list(Both as any, (text) => ({ text, color: "red" }), { renamedFrom: ["items"] }, "cards")
    const b = await one(dir, P, next)
    await b.tell("save", { text: "eggs" })
    for (const n of [2, 1, 0]) { await b.tell("undo"); expect((await all(b)).length).toBe(n) }
    await b.kill()
    const c = await one(dir, P, next)
    for (const n of [1, 2, 3]) { await c.tell("redo"); expect((await all(c)).length).toBe(n) }
  })
})
