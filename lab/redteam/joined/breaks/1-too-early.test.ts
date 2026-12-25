/** "Construction can read nothing, wait for nothing and touch no service." What it costs, and where it is not so. */
import { Config, Context, Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { all, folder, handlers, looking, none, one, opening, P, plain, Program, State, Texts, why } from "../kit.ts"

const Args = (args: any) => Program.make("p", { args, inputs: { save: { text: Schema.String } }, views: { all: Schema.Json } })
const withArgs = (program: any): any => program.toLayer(Effect.gen(function*() {
  const texts = yield* State.make("texts", Texts)
  yield* program.view("all", State.get(texts))
  return { save: handlers(texts).save }
}))
const start = (dir: string, program: any, args: object) => opening(dir, withArgs(program), program, { args })

describe("a setting has only one door, `args`, and that door is locked for life", () => {
  it("A1: a setting that changes (a price, a time limit) means the process never opens again, and the refusal names no way out", async () => {
    const dir = folder()
    const Shop = Args({ price: Schema.Int })
    expect(await start(dir, Shop, { price: 5 })).toBe("opened")
    expect(await start(dir, Shop, { price: 6 })).toEqual(["p was started with other arguments, and they stand for its whole life"])
  })
  it("A2: a release that adds an argument, with defaults as the README says for any new field, refuses every process there is", async () => {
    const dir = folder()
    expect(await start(dir, Args({ folder: Schema.String }), { folder: "repo" })).toBe("opened")
    const branch = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("main")), Schema.withDecodingDefaultKey(Effect.succeed("main")))
    expect(await start(dir, Args({ folder: Schema.String, branch }), { folder: "repo" })).toEqual([expect.stringContaining("other arguments")])
  })
})

describe("what construction and a step can still reach", () => {
  it("A3: construction can act at once. So a look at a change that is then declined has acted, and so has a refused start", async () => {
    let written = 0
    const layer = plain(Effect.andThen(Effect.sync(() => void written++), State.make("texts", Texts)))
    const dir = folder()
    expect((await looking(dir, layer)).problems).toHaveLength(1)
    expect(await opening(dir, layer)).toHaveLength(1)
    expect(written).toBe(2)
  })
  it("A4: a setting can be read after all, with `Config`, and a state's name can hang on it", async () => {
    process.env["LAB_TENANT"] = "a"
    const layer = plain(Effect.flatMap(Effect.orDie(Config.String("LAB_TENANT") as any), (tenant: any) => State.make(`of-${tenant}`, Texts)))
    expect((await looking(folder(), layer)).unsaved).toContain("of-a")
  })
  it("A5: a handler reaches a host's service with `Effect.serviceOption`, and it compiles. The step fails, and the service has acted", async () => {
    const sent: Array<string> = []
    class Mail extends Context.Service<Mail, { readonly send: (text: string) => void }>()("test/Mail") {}
    const Bad = Program.make("p", { inputs: { save: { text: Schema.String } }, error: Schema.String })
    const layer = Bad.toLayer(Effect.succeed(Bad.of({
      save: ({ text }) => Effect.gen(function*() {
        const mail = yield* Effect.serviceOption(Mail)
        if (mail._tag === "Some") mail.value.send(text)
        return yield* Effect.fail("no")
      })
    })))
    const copy = await one(folder(), Bad, layer, { extra: Layer.succeed(Mail, { send: (text) => void sent.push(text) }) as never })
    expect(why(await copy.exit("save", { text: "milk" }))).toContain("no")
    expect(sent).toEqual(["milk"])
  })
})
void [all, none, P]
