/** What the experiment with agents asked of a kernel (`lab/findings/change2/REPORT.md`): a wire over a changed event, renames of libraries, refusals that name the way out, and reading a state in a test. */
import { Effect, Schema, Scope } from "effect"
import { describe, expect, it } from "vitest"
import * as Every from "../lib/Every.ts"
import * as RateLimit from "../lib/RateLimit.ts"
import * as Sequence from "../lib/Sequence.ts"
import { all, Connection, folder, looking, none, one, opening, P, plain, Program, quiet, rows, State, Texts, undoable, until, Zero } from "./kit.ts"

describe("a wire over a changed event", () => {
  it("W1 CLOSED: the event gets a field, both start again, and old events are sent again in the new shape. Each is there once, and the wire goes on", async () => {
    const n = { n: Schema.Int }
    const made = (from: any, to: any) => {
      const From = Program.make("from", { inputs: { say: n }, events: { said: from } })
      const To = Program.make("to", { inputs: { hear: to }, views: { got: Schema.Json } })
      return { From, To, from: From.toLayer({ say: ({ n }) => From.emit("said", { n, why: "new" } as any) }), to: To.toLayer(Effect.gen(function*() {
        const got = yield* State.make("got", { schema: Schema.Array(Schema.Int), defaultValue: () => [] })
        yield* To.view("got", State.get(got))
        return To.of({ hear: ({ n }: any) => State.update(got, (all) => [...all, n]) } as any)
      })) }
    }
    const wide = { ...n, why: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("old"))) }
    const dir = folder()
    const life = async (code: ReturnType<typeof made>, says: ReadonlyArray<number>, want: ReadonlyArray<number>) => {
      const a = await one(dir, code.From, code.from as any, { id: "from" })
      const b = await one(dir, code.To, code.to as any, { id: "to" })
      await a.run(Effect.provideService(Connection.make("wire", { from: a.p, event: "said", to: b.p, input: "hear" } as any), Scope.Scope, a.scope) as any)
      for (const n of says) await a.tell("say", { n })
      await until(async () => ((await view(b)) as Array<number>).length >= want.length)
      expect(await view(b)).toEqual(want)
      await a.kill()
      await b.kill()
    }
    const view = (copy: any) => copy.run(copy.p.view("got"))
    await life(made(n, n), [1, 2, 3], [1, 2, 3])
    expect(rows(dir, "connections/").at(-1)!.body.at).toBeLessThan(4) // It has not noted these, so it does send them again.
    await life(made(wide, wide), [4], [1, 2, 3, 4])
  })
})

/** Saves a number of each library, so that all of them keep something. */
const kept = (names: { readonly ids?: string; readonly limit?: string; readonly tick?: string }, more: Effect.Effect<unknown, never, any> = Effect.void): any =>
  P.toLayer(Effect.gen(function*() {
    yield* more
    const seen = yield* State.make("seen", Texts)
    const ids = names.ids === undefined ? undefined : yield* Sequence.make(names.ids)
    const limit = names.limit === undefined ? undefined : yield* RateLimit.make(names.limit, { max: 2, per: "1 day" })
    if (names.tick !== undefined) yield* Every.make(names.tick, "1 day", Effect.void)
    yield* P.view("all", State.get(seen))
    return { ...none, save: () => Effect.gen(function*() {
      if (limit) yield* Effect.orDie(limit.take as any)
      if (ids) { const id = yield* ids.next; yield* State.update(seen, (all) => [...all, String(id)]) }
    }) }
  }) as any)
const started = async () => {
  const dir = folder()
  const a = await one(dir, P, kept({ ids: "ids", limit: "calls", tick: "beat" }))
  await a.tell("save", { text: "" })
  await until(() => rows(dir, "steps/p").length >= 3)
  await a.kill()
  return dir
}

describe("a library's name", () => {
  it("N1 CLOSED: every library can be renamed by its program, with no option of the library, a waiting timer too", async () => {
    const dir = await started()
    const renames = Effect.all([State.rename("ids", "numbers"), State.rename("calls", "uses"), State.rename("beat", "tick")])
    const b = await one(dir, P, kept({ ids: "numbers", limit: "uses", tick: "tick" }, renames))
    await b.tell("save", { text: "" })
    expect(await all(b)).toEqual(["1", "2"])
    expect(String(await b.exit("save", { text: "" }))).toMatch(/RateLimited/) // The limit kept its count too.
    expect((await b.run(b.p.requests)).map(({ command }) => command)).toEqual(["tick"])
    await b.kill()
    // Renamed again, with the first rename still in the code, and one that skipped a release.
    const twice = [State.rename("ids", "numbers"), State.rename("numbers", "n"), State.rename("calls", "uses"), State.rename("beat", "tick")]
    for (const at of [dir, await started()]) expect(await opening(at, kept({ ids: "n", limit: "uses", tick: "tick" }, Effect.all(twice)))).toBe("opened")
  })
  it("N2 CLOSED: a library that is gone is retired by the name its user gave it", async () => {
    const dir = await started()
    const gone = Effect.all([State.retire("ids"), State.retire("calls"), State.retire("beat")])
    const b = await one(dir, P, kept({}, gone))
    expect([await all(b), await b.run(b.p.requests)]).toEqual([["1"], []])
  })
})

describe("a refusal names the way out", () => {
  const line = /Write {2}(.+?) {2}/g
  it("N3 CLOSED: for a library it names the line that made it and the line to write, and never its private name", async () => {
    const dir = await started()
    const said = await opening(dir, kept({ ids: "numbers", limit: "uses", tick: "tick" })) as ReadonlyArray<string>
    expect(said.map((text) => [text.split(" is not here")[0], [...text.matchAll(line)].map(([, code]) => code)[0]]).sort()).toEqual([
      [`Every.make("beat")`, `yield* State.rename("beat", "tick")`],
      [`RateLimit.make("calls")`, `yield* State.rename("calls", "uses")`],
      [`Sequence.make("ids")`, `yield* State.rename("ids", "numbers")`]
    ])
    expect(said.join()).not.toMatch(/ids\/next|calls\/window/)
    expect(said.join()).toMatch(/State\.retire\("ids"\)/)
  })
  it("N3 CLOSED: for a state or a command of the program it names the line, and where it goes", async () => {
    const dir = folder()
    const a = await one(dir, P, undoable())
    await a.tell("save", { text: "a" })
    await a.kill()
    expect(await opening(dir, undoable(Effect.void, "cards"))).toEqual([
      `no state is named "texts", and one is saved. Renamed? Write  renamedFrom: ["texts"]  in the options of "cards". Gone on purpose? Write  yield* State.retire("texts")  in the program`
    ])
    expect(await opening(dir, undoable(Effect.void, "texts", { schema: Schema.Array(Schema.Int) }))).toEqual([expect.stringMatching(/Write {2}migrations: \{ 1: State\.migration\(/)])
  })
  it("N3 CLOSED: a library that changed inside says that it is for its author", async () => {
    const lib = (state: string, options: object = {}) => State.library("box", `Box.make("box")`, State.make(`box/${state}`, { ...Zero, ...options }))
    const make = (made: Effect.Effect<any, never, any>): any => P.toLayer(Effect.gen(function*() {
      const n = yield* made
      yield* P.view("all", Effect.succeed([]))
      return { ...none, save: () => State.update(n as State.State<number>, (n) => n + 1) }
    }) as any)
    const dir = folder()
    const a = await one(dir, P, make(lib("one")))
    await a.tell("save", { text: "" })
    await a.kill()
    expect(await opening(dir, make(lib("two")))).toEqual([expect.stringMatching(/^Box\.make\("box"\) kept "box\/one" before.*for the author of that library/)])
    expect(await opening(dir, make(lib("one", { schema: Schema.String, defaultValue: () => "" })))).toEqual([expect.stringMatching(/private to Box\.make\("box"\).*for the author/)])
    expect(await opening(dir, make(lib("two", { renamedFrom: ["box/one"] })))).toBe("opened")
  })
  it("N3: what a refusal says is what a look says", async () => {
    const dir = await started()
    const code = kept({ ids: "numbers" })
    expect((await looking(dir, code)).problems).toEqual(await opening(dir, code))
  })
})

it("N4 CLOSED: a test or a tool reads any state by name, with nothing on record", async () => {
  const dir = folder()
  const p = await one(dir, P, undoable(Effect.andThen(State.make("n", Zero), State.family("told", Texts))))
  await p.tell("save", { text: "a" })
  await quiet(dir, p)
  const before = rows(dir, "").length
  const saved = (name: string, ...key: ReadonlyArray<string>) => p.run(p.p.saved(name, ...key))
  expect([await saved("texts"), await saved("n"), await saved("told", "x/y")]).toEqual([["a"], 0, []])
  await expect(saved("text")).rejects.toThrow(/no state "text". It has: .*texts.*told \(a family/)
  await expect(saved("told")).rejects.toThrow(/a family: give a key/)
  expect(rows(dir, "").length).toBe(before)
  void plain
})
