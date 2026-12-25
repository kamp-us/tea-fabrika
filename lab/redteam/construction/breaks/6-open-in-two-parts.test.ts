/** The new open: a look, then a claim. A copy that only looked, and a stop at every storage call of an open. All HOLD, but for B5 in file 2. */
import { Array, Effect } from "effect"
import { describe, expect, it } from "vitest"
import { all, folder, handlers, none, one, opening, P, plain, rows, State, Texts, Undo, undoable, until, Zero } from "../kit.ts"
import * as Disk from "../../../candidates/ledger/test/disk.ts"
import { Process } from "../../../findings/construction/kalfa/index.ts"
import { Exit, Layer, ManagedRuntime, Scope } from "effect"
import { join } from "node:path"

const cards: any = P.toLayer(Effect.gen(function*() {
  const texts = yield* State.make("cards", Texts, { renamedFrom: ["texts"] })
  yield* State.make("tags", Zero)
  return (yield* Undo.make()).around(handlers(texts))
}) as any)

/** Opens with a disk that dies at the nth statement of the open itself. Says whether it got open. */
const cutOpen = async (dir: string, layer: any, n: number, settings = {}) => {
  const disk = Disk.open(join(dir, "ledger.db"), { grain: "statement" })
  const runtime = ManagedRuntime.make(Layer.provideMerge(layer, disk.layer) as Layer.Layer<any>)
  const scope = Effect.runSync(Scope.make())
  await runtime.runPromise(Effect.void) // The ledger makes its tables here.
  disk.killAt(n)
  const opened = await Promise.race([
    runtime.runPromise(Scope.provide(Process.make(P, { id: "p", restart: undefined, settings: { recheck: "20 millis", ...settings } } as any) as any, scope) as any).then(() => true, () => false),
    disk.died.then(() => false)
  ])
  disk.kill()
  await Effect.runPromise(Scope.close(scope, Exit.void).pipe(Effect.timeout("100 millis"), Effect.ignore))
  return opened
}

describe("a stop at every statement of an open that renames, adds a state, and reads a snapshot", () => {
  it.each([1_000_000, 50])("leaves either the old process or the new one, whole (snapshot over %i characters)", async (snapshot) => {
    let [old, renamed, n] = [0, 0, 0]
    for (let opened = false; !opened; ) {
      n += 1
      const dir = folder()
      const a = await one(dir, P, undoable(), { settings: { snapshot } })
      for (const text of ["milk", "bread", "eggs"]) await a.tell("save", { text })
      await a.kill()
      opened = await cutOpen(dir, cards, n, { snapshot })
      // Whichever code fits what is on file now must find everything, and undo must go on.
      const oldOpens = (await opening(dir, undoable())) === "opened"
      oldOpens ? old++ : renamed++
      const next = await one(dir, P, oldOpens ? undoable() : cards)
      expect(await all(next)).toEqual(["milk", "bread", "eggs"])
      await next.tell("undo")
      expect(await all(next)).toEqual(["milk", "bread"])
      await next.kill()
      if (n > 400) throw new Error("the open never ended")
    }
    expect([old > 5, renamed > 0]).toEqual([true, true])
  }, 60_000)
})

describe("a copy that only looked", () => {
  it("20 refused starts beside a running copy: every message is one step, the running copy is never ended, and nothing of theirs is on file", async () => {
    const dir = folder()
    const a = await one(dir, P, plain())
    let going = true
    let sent = 0
    const traffic = (async () => { while (going) { await a.tell("save", { text: String(sent++) }) } })()
    for (let i = 0; i < 20; i++) {
      const reasons = await opening(dir, plain(Effect.andThen(State.make("texts", Zero), Effect.sleep("1 millis"))))
      expect(reasons).toContain(`two states are named "texts"`)
    }
    going = false
    await traffic
    expect(await all(a)).toEqual(Array.makeBy(sent, String))
    expect(rows(dir, "steps/p").filter(({ type }) => type === "opened").length).toBe(1)
  })
  it("two new copies that open at once over a busy old one: one owns the process in the end, and nothing is lost or doubled", async () => {
    for (let round = 0; round < 10; round++) {
      const dir = folder()
      const first = await one(dir, P, plain())
      await first.tell("save", { text: "0" }, "m0")
      const [b, c] = await Promise.all([one(dir, P, plain()), one(dir, P, plain(Effect.sleep("1 millis")))])
      await Promise.all([1, 2, 3, 4].map((n) => (n % 2 ? b : c).tell("save", { text: String(n) }, `m${n}`)))
      const last = await one(dir, P, plain())
      expect([...(await all(last))].sort()).toEqual(["0", "1", "2", "3", "4"])
    }
  })
})
void [none, until]
