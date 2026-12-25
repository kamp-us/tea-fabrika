/** First values, old code after new code, and the line a refusal tells an author to write. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { all, Every, folder, handlers, looking, none, one, opening, P, plain, Program, rows, Sequence, State, Texts, undoable, until, why } from "../kit.ts"

describe("a first value is saved by the first step that reads it", () => {
  it("D1: not for a member of a family. A first value that is not a constant is another one at each read, also twice in one step, though the option's text says it stands", async () => {
    const Id = Program.make("p", { inputs: { look: {} }, replies: { look: Schema.Array(Schema.String) } })
    const layer = Id.toLayer(Effect.gen(function*() {
      const token = yield* State.family("token", { schema: Schema.String, defaultValue: () => crypto.randomUUID() as string })
      return Id.of({ look: () => Effect.all([State.get(token("a")), State.get(token("a"))]) })
    }))
    const copy = await one(folder(), Id, layer)
    const seen = [...await copy.tell("look"), ...await copy.tell("look")]
    expect(new Set(seen).size).toBe(4)
  })
  it("D2: not when that step fails. The failure tells the sender a first value, and the next step has another", async () => {
    const Id = Program.make("p", { inputs: { claim: {}, look: {} }, replies: { look: Schema.String }, error: Schema.String })
    const layer = Id.toLayer(Effect.gen(function*() {
      const id = yield* State.make("id", { schema: Schema.String, defaultValue: () => crypto.randomUUID() as string })
      return Id.of({ claim: () => Effect.flatMap(State.get(id), (id) => Effect.fail(id)), look: () => State.get(id) })
    }))
    const copy = await one(folder(), Id, layer)
    const told = why(await copy.exit("claim")).replaceAll('"', "")
    expect(told).toHaveLength(36)
    expect(await copy.tell("look")).not.toBe(told)
  })
  it("D3: the old fault is back for what is only shown. A process that ran for a year on a first value of 1 has 100 after a release that changes the default", async () => {
    const Limit = Program.make("p", { inputs: { save: {} }, views: { limit: Schema.Int } })
    const code = (first: number) => Limit.toLayer(Effect.gen(function*() {
      const limit = yield* State.make("limit", { schema: Schema.Int, defaultValue: () => first })
      yield* Limit.view("limit", State.get(limit))
      return Limit.of({ save: () => Effect.void })
    }))
    const dir = folder()
    const a = await one(dir, Limit, code(1))
    await a.tell("save")
    expect(await a.run(a.p.view("limit"))).toBe(1)
    await a.kill()
    const b = await one(dir, Limit, code(100))
    expect(await b.run(b.p.view("limit"))).toBe(100)
  })
})

describe("U6, going back from code that was opened and did nothing", () => {
  it("D4: with a timer in it, it did something. The old code is locked out by the open alone, with no message sent", async () => {
    const dir = folder()
    await (await one(dir, P, plain())).kill()
    const next = await one(dir, P, plain(Every.make("scan", "1 day", Effect.void)))
    await until(() => rows(dir, "steps/p").length >= 4)
    await next.kill()
    expect(await opening(dir, plain())).toEqual([expect.stringMatching(/scan/)])
  })
})

describe("the line a refusal tells an author to write", () => {
  /** Two counters, so that a mix-up shows. */
  const two = (a: string, b: string, more: Effect.Effect<unknown, never, any> = Effect.void, turned = false): any => P.toLayer(Effect.gen(function*() {
    yield* more
    const texts = yield* State.make("texts", Texts)
    yield* P.view("all", State.get(texts))
    const second = turned ? yield* Sequence.make(b) : undefined
    const first = yield* Sequence.make(a)
    const other = second ?? (yield* Sequence.make(b))
    return { ...none, save: ({ text }: any) => Effect.flatMap(text === "a" ? first.next : other.next, (n) => State.update(texts, (all) => [...all, `${text}${n}`])) }
  }) as any)
  const counted = async () => {
    const dir = folder()
    const a = await one(dir, P, two("notes", "users"))
    for (const text of ["a", "a", "a", "b"]) await a.tell("save", { text })
    await a.kill()
    return dir
  }
  const lines = (said: ReadonlyArray<string> | "opened") => (said as ReadonlyArray<string>).map((text) => /State\.rename\("[^"]*", "[^"]*"\)/.exec(text)![0]).sort()
  it("N1: two libraries of one kind renamed in one release: both refusals name the same new name, so one of them is wrong", async () => {
    const said = await opening(await counted(), two("cards", "people"))
    expect(lines(said)).toEqual([`State.rename("notes", "cards")`, `State.rename("users", "cards")`])
  })
  it("N2: an author who takes the first line and finds the second by what is left gets the two counters crossed, in silence, when the lines stand in another order", async () => {
    const dir = await counted()
    const said = lines(await opening(dir, two("cards", "people", Effect.void, true)))
    expect(said).toEqual([`State.rename("notes", "people")`, `State.rename("users", "people")`])
    const copy = await one(dir, P, two("cards", "people", Effect.andThen(State.rename("notes", "people"), State.rename("users", "cards")), true))
    await copy.tell("save", { text: "a" })
    expect((await all(copy)).at(-1)).toBe("a2") // The third note had number 3, so 2 is given a second time.
  })
  it("N3: old code over data with a field it does not know is told to add a default or to write a migration, and not that newer code may have written it. The migration drops the field", async () => {
    const Item = (fields: any): any => Schema.Array(Schema.Struct(fields))
    const Items = Program.make("p", { inputs: { save: { text: Schema.String } }, views: { all: Schema.Json } })
    const code = (schema: any, make: (text: string) => object, options: object = {}): any => Items.toLayer(Effect.gen(function*() {
      const items = yield* State.make("items", { schema, defaultValue: () => [], ...options } as any)
      yield* Items.view("all", State.get(items) as any)
      return Items.of({ save: ({ text }) => State.update(items, (all: any) => [...all, make(text)]) })
    }))
    const [Old, New] = [Item({ text: Schema.String }), Item({ text: Schema.String, color: Schema.String })]
    const dir = folder()
    const a = await one(dir, Items, code(New, (text) => ({ text, color: "red" })))
    await a.tell("save", { text: "milk" })
    await a.kill()
    const [said] = await opening(dir, code(Old, (text) => ({ text })), Items) as ReadonlyArray<string>
    expect(said).toMatch(/A new field\? .*Another shape or meaning\? Write {2}migrations/)
    expect(said).not.toMatch(/newer|later|older/)
    const obeyed = code(Old, (text) => ({ text }), { migrations: { 1: State.migration(New, (all: any) => all.map(({ text }: any) => ({ text }))) } })
    const b = await one(dir, Items, obeyed)
    expect(await b.run(b.p.view("all"))).toEqual([{ text: "milk" }])
  })
})
void [handlers, looking, undoable]
