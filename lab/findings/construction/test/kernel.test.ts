/** The promises the product must not lose, on the construction form. The shared suite and `real/` hold more of the first two. */
import { DatabaseSync } from "node:sqlite"
import { join } from "node:path"

import { Array, Cause, Effect, Exit, Schema } from "effect"
import { describe, expect, it } from "vitest"

import { Host, Program, State, Step } from "../kalfa/index.ts"
import * as Undo from "../lib/Undo.ts"
import { Notes, NotesLayer } from "../programs/Notes.ts"
import { folder, gate, one, rows, said, sleep, until } from "./support.ts"

const failure = (exit: Exit.Exit<unknown, any>) => (Exit.isFailure(exit) ? Cause.squash(exit.cause) as any : undefined)
const P = Program.make("p", { inputs: { go: {}, look: {}, ...Undo.inputs }, events: { did: { n: Schema.Int }, seen: { n: Schema.Int }, ...Undo.events } })
/** Counts, with undo. `around` is what the test does before and after the count. */
const layer = (around: (count: Effect.Effect<void, never, any>) => Effect.Effect<void, never, any> = (count) => count) =>
  P.toLayer(Effect.gen(function*() {
    const n = yield* State.make("n", Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))))
    const undo = yield* Undo.make()
    const count = Effect.flatMap(State.updateAndGet(n, (x) => x + 1), (n) => P.emit("did", { n }))
    return undo.around({ go: () => around(count), look: () => Effect.flatMap(State.get(n), (n) => P.emit("seen", { n })) })
  })) as any
const counted = (dir: string) => said(dir).flatMap((event) => (event.did ? [event.did.n] : []))

describe("two writers on one journal", () => {
  it("a copy frozen in a step wakes after a newer copy did that step: it writes nothing, and tells its sender the truth", async () => {
    const dir = folder()
    const hold = gate()
    let reached = false
    const old = await one(dir, P, layer((count) => Effect.sync(() => (reached = true)).pipe(Effect.andThen(hold.wait), Effect.andThen(count))))
    const asked = old.exit("go", {}, "g1")
    await until(() => reached)
    const next = await one(dir, P, layer())
    await next.tell("go", {}, "g1")
    const before = rows(dir, "steps/p").length
    hold.open()
    expect(await asked).toEqual(Exit.succeed([{ _tag: "did", n: 1 }]))
    expect(await old.run(old.p.ended)).toMatchObject({ _tag: "TakenOver" })
    expect(rows(dir, "steps/p").length).toBe(before)
  })

  it("a copy that wrote between another's look and its first write is not overtaken unseen: the other looks again", async () => {
    const dir = folder()
    const old = await one(dir, P, layer())
    let constructions = 0
    // The old copy does a step while the new one constructs its program, after it has read what is saved.
    const slow = P.toLayer(Effect.gen(function*() {
      const n = yield* State.make("n", Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))))
      const undo = yield* Undo.make()
      if (++constructions === 1) yield* Effect.promise(() => old.tell("go"))
      return undo.around({ go: () => Effect.void, look: () => Effect.flatMap(State.get(n), (n) => P.emit("seen", { n })) })
    })) as any
    const next = await one(dir, P, slow)
    expect(constructions).toBe(2)
    expect(await next.tell("look")).toMatchObject([{ n: 1 }])
  })

  it("twelve copies opened in turn on one file while messages pour in: every confirmed message is one step", async () => {
    const dir = folder()
    const sent: Array<Promise<unknown>> = []
    for (let i = 0; i < 12; i++) {
      const copy = await one(dir, P, layer())
      sent.push(...globalThis.Array.from({ length: 5 }, (_, j) => copy.tell("go", {}, `${i}-${j}`)))
      await sleep(i % 3)
    }
    await Promise.all(sent)
    expect(counted(dir)).toEqual(globalThis.Array.from({ length: 60 }, (_, i) => i + 1))
  })
})

describe("an accepted input is safe", () => {
  it("the copy dies right after it took the input. New code that does not fit is refused, and the old code then does the input, with no sender", async () => {
    const dir = folder()
    const a = await one(dir, P, layer())
    a.disk.killAt(2)
    void a.exit("go", {}, "m").catch(() => undefined)
    await a.disk.died
    await a.kill()
    expect([rows(dir, "inbox/p").length, counted(dir)]).toEqual([1, []])
    const renamed = P.toLayer(Effect.as(State.make("m", Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))), {} as never)) as any
    await expect(one(dir, P, renamed)).rejects.toMatchObject({ _tag: "NotOpened" })
    await one(dir, P, layer())
    await until(() => counted(dir).length === 1)
  })
})

describe("a host refuses a whole step", () => {
  it("nothing is kept, not in undo's private history either, and no catch or retry in the program sees it", async () => {
    const dir = folder()
    const seen: Array<string> = []
    let refuse = true
    const request = Effect.suspend(() => (refuse ? Host.deny : Effect.void))
    const caught = request.pipe(Effect.catchCause(() => Effect.sync(() => void seen.push("caught"))), Effect.retry({ times: 3 }), Effect.exit)
    const p = await one(dir, P, layer((count) => count.pipe(Effect.andThen(caught), Effect.andThen(Effect.sync(() => void (refuse && seen.push("went on")))))))
    expect(failure(await p.exit("go", {}, "g"))).toMatchObject({ _tag: "StepRefused", reason: "denied" })
    expect([seen, counted(dir)]).toEqual([[], []])
    refuse = false
    expect(await p.tell("undo")).toMatchObject([{ _tag: "nothingToUndo" }])
    expect(await p.tell("go")).toMatchObject([{ n: 1 }])
  })
})

describe("the steps decide, and a snapshot is a copy", () => {
  const settings = { snapshot: 200 }
  const run = async (dir: string) => {
    const p = await one(dir, Notes, NotesLayer, { settings })
    for (let i = 0; i < 20; i++) await p.tell("save", { text: `note ${i}` })
    await p.tell("undo")
    await p.kill()
    expect(rows(dir, "snapshots/p").length).toBeGreaterThan(2)
  }
  const answers = async (dir: string) => {
    const p = await one(dir, Notes, NotesLayer, { settings })
    const events = []
    for (const [tag, data] of [["find", { text: "" }], ["undo", {}], ["redo", {}], ["redo", {}], ["save", { text: "last" }], ["find", { text: "" }]] as const) {
      events.push(await p.tell(tag, data))
    }
    await p.kill()
    return events
  }
  const change = (dir: string, sql: string) => {
    const db = new DatabaseSync(join(dir, "ledger.db"))
    const { changes } = db.prepare(sql).run()
    db.close()
    expect(Number(changes)).toBeGreaterThan(0)
  }

  it.each([
    ["untouched", undefined],
    ["emptied", `UPDATE ledger_entries SET body = '{"text":"{}","print":1}' WHERE stream = 'snapshots/p'`],
    ["changed by one word", `UPDATE ledger_entries SET body = replace(body, 'note 3', 'nose 3') WHERE stream = 'snapshots/p'`],
    ["gone", `DELETE FROM ledger_entries WHERE stream = 'snapshots/p'`]
  ])("the snapshots are %s, and notes, undo, redo and the next id are the same", async (_, sql) => {
    const [plain, other] = [folder(), folder()]
    await run(plain)
    await run(other)
    if (sql !== undefined) change(other, sql)
    expect(await answers(other)).toEqual(await answers(plain))
  })

  it("undo's private history is in the same entry as the step it remembers, so no stop parts the two", async () => {
    const dir = folder()
    await run(dir)
    const steps = rows(dir, "steps/p").filter(({ type }) => type === "step").slice(0, 20)
    expect(steps.every(({ body }) => Array.contains(body.changes.map((c: any) => c.state), "@kalfa/undo/stacks"))).toBe(true)
  })
})

describe("a limit of construction", () => {
  it("work that construction starts can reach outside before the start is refused. An empty step first makes it wait", async () => {
    const dir = folder()
    await (await one(dir, P, layer())).kill()
    const calls: Array<string> = []
    const poller = (wait: Effect.Effect<void, never, any>, name: string) =>
      P.toLayer(Effect.as(Effect.forkScoped(Effect.andThen(wait, Effect.sync(() => calls.push(name)))).pipe(Effect.andThen(Effect.sleep("5 millis"))), {} as never)) as any
    await expect(one(dir, P, poller(Effect.void, "at once"))).rejects.toMatchObject({ _tag: "NotOpened" })
    await expect(one(dir, P, poller(Step.run(Effect.void), "after an empty step"))).rejects.toMatchObject({ _tag: "NotOpened" })
    expect(calls).toEqual(["at once"])
  })
})
