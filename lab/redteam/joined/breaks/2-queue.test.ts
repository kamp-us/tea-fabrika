/** One queue for everything: what blocks it, and what then stands behind it. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { all, asked, Command, folder, looking, none, one, opening, P, plain, Program, rows, State, Texts, until, why } from "../kit.ts"

describe("a message that dies", () => {
  /** Dies on a text that starts with "!". */
  const Bad = Program.make("p", { inputs: { save: { text: Schema.String }, other: {} }, views: { all: Texts.schema } })
  const code = (program: any = Bad, more: object = {}): any => program.toLayer(Effect.gen(function*() {
    const texts = yield* State.make("texts", Texts)
    yield* program.view("all", State.get(texts))
    return { save: ({ text }: any) => (text.startsWith("!") ? Effect.die("a bug") : State.update(texts, (all) => [...all, text])), other: () => Effect.void, ...more }
  }) as any)
  const poisoned = async () => {
    const dir = folder()
    const a = await one(dir, Bad, code())
    expect(why(await a.exit("save", { text: "!" }))).toContain("a bug")
    await a.kill()
    return dir
  }
  it("Q1: the natural cure, a schema that no longer takes such a message, is refused because of that message. It is told to let the code before finish it, and that code dies of it", async () => {
    const dir = await poisoned()
    const Tight = Program.make("p", { inputs: { save: { text: Schema.String.check(Schema.isPattern(/^[^!]/)) }, other: {} }, views: { all: Texts.schema } })
    expect(await opening(dir, code(Tight), Tight)).toEqual([expect.stringContaining("Or let the code before finish it first")])
    const before = await one(dir, Bad, code())
    expect(why(await before.exit("other"))).toContain("a bug")
  })
  it("Q2: an answer whose step dies. `abandon` is the way to give up on a request, and it waits behind the answer for ever", async () => {
    const layer = P.toLayer(Effect.gen(function*() {
      const texts = yield* State.make("texts", Texts)
      yield* P.view("all", State.get(texts))
      const ask = yield* Command.make("ask", { payload: {}, success: Schema.String, run: () => Effect.succeed("odd"), onSuccess: () => Effect.die("a bug in the answer") })
      return { ...none, save: () => Command.request(ask, {}) }
    }) as any) as any
    const dir = folder()
    const a = await one(dir, P, layer)
    await a.tell("save", { text: "" })
    await a.run(a.p.ended)
    const [request] = await asked(a)
    await a.run(a.p.abandon(request!.id))
    await a.kill()
    for (let i = 0; i < 2; i++) {
      const b = await one(dir, P, layer)
      expect(String(((await b.run(b.p.ended)) as any).cause)).toContain("a bug in the answer")
      expect((await asked(b)).map(({ command }) => command)).toEqual(["ask"])
      await b.kill()
    }
    expect(rows(dir, "inbox/p").map(({ type }) => type)).toEqual(["input", "answer", "abandon"])
  })
})

describe("two versions alive for a moment", () => {
  it("Q3: the old copy takes a message in that the new copy's code does not know. The new copy dies of it, though its start was checked and accepted", async () => {
    const Old = Program.make("p", { inputs: { save: { text: Schema.String }, legacy: {} } })
    const New = Program.make("p", { inputs: { save: { text: Schema.String } } })
    const [old, next] = [Old.toLayer(Effect.succeed(Old.of({ save: () => Effect.void, legacy: () => Effect.void }))), New.toLayer(Effect.succeed(New.of({ save: () => Effect.void })))]
    const dir = folder()
    // The product's own setting: an idle copy asks once a second whether it was replaced.
    const a = await one(dir, Old, old, { settings: { recheck: "1 second" } })
    await a.tell("save", { text: "" })
    const b = await one(dir, New, next)
    await a.post("legacy") // It answers that the message is safe.
    expect(await b.run(b.p.ended)).toMatchObject({ _tag: "Stopped" })
    await b.kill()
    expect(await opening(dir, next, New)).toEqual([expect.stringContaining(`a message "legacy" waits`)])
  })
})
void [all, looking, plain, until]
