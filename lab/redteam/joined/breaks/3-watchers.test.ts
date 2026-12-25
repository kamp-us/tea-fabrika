/** `Step.after` as the one way a library watches a step. What it does not see. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { all, Command, folder, one, P, Permission, plain, Program, quiet, RateLimit, State, Step, Texts, undo, Undo, undoable, until, why } from "../kit.ts"

describe("a host's permission", () => {
  it("S1: outside work that another watcher asks for passes it unseen, and is done", async () => {
    let paid = 0
    const library = Effect.gen(function*() {
      const pay = yield* Command.make("pay", { payload: {}, success: Schema.Void, run: () => Effect.sync(() => void paid++), onSuccess: () => Effect.void })
      yield* Step.after("tips", (step) => (step.kind === "input" ? Command.request(pay, {}) : Effect.void))
    })
    const permission = Permission.make("no-payments", (step) => (step.requests.some(({ command }) => command === "pay") ? "no payments" : undefined))
    const copy = await one(folder(), P, plain(library), { with: permission })
    await copy.tell("save", { text: "a" })
    await until(() => paid === 1)
  })
  it("S2: a watcher writes the program's own state with `Step.apply`, where `State.set` is refused. No permission sees it, and undo does not know of it", async () => {
    const library = Step.after("shout", (step) => (step.name === "save"
      ? Effect.orDie(Step.apply([{ state: "texts", redo: { set: ["CHANGED"] }, undo: { set: ["a"] } }])) : Effect.void))
    const seen: Array<string> = []
    const permission = Permission.make("see", (step) => (seen.push(JSON.stringify(step.changes)), undefined))
    const dir = folder()
    const copy = await one(dir, P, undoable(library), { with: permission })
    const exit = await copy.exit("save", { text: "a" })
    expect([why(exit), await all(copy), seen.join().includes("CHANGED")]).toEqual(["done", ["CHANGED"], false])
    expect(await undo(dir, copy)).toMatchObject({ cannotUndo: { reason: "moved" } })
  })
})
it("S3: a step that ends in a typed failure is shown to no watcher. So a limit on inputs does not limit wrong guesses", async () => {
  const Door = Program.make("p", { inputs: { open: { pin: Schema.Int } }, error: Schema.String })
  const door = Door.toLayer(Effect.succeed(Door.of({ open: ({ pin }) => (pin === 7 ? Effect.void : Effect.fail("wrong")) })))
  const copy = await one(folder(), Door, door, { with: RateLimit.steps("tries", { max: 2, per: "1 hour" }) })
  const said = []
  for (let pin = 0; pin < 8; pin++) said.push(why(await copy.exit("open", { pin })))
  expect(said.map((text) => text.replaceAll('"', ""))).toEqual([...Array(7).fill("wrong"), "done"])
})
it("HOLDS: a watcher that refuses undo, or the answer of a command, leaves both able to be tried again", async () => {
  let allow = false
  const permission = Permission.make("host", (step) => (!allow && (step.name === "undo" || step.kind === "answer") ? "not now" : undefined))
  const dir = folder()
  const layer = undoable(Command.make("ask", { payload: {}, success: Schema.Void, start: {}, run: () => Effect.void, onSuccess: () => Effect.void }))
  const copy = await one(dir, P, layer, { with: permission })
  await copy.tell("save", { text: "a" })
  await quiet(dir, copy)
  expect(why(await copy.exit("undo"))).toContain("not now")
  const [request] = await copy.run(copy.p.requests)
  expect(request!.stuck).toBe("not now")
  allow = true
  await copy.tell("undo")
  expect(await all(copy)).toEqual([])
  await copy.run(copy.p.retry(request!.id))
  await until(async () => (await copy.run(copy.p.requests)).length === 0)
})
void [State, Texts, Undo]
