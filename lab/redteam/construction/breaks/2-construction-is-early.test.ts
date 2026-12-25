/** Construction runs before the names are settled, before the process is ours, and as often as it takes. What that breaks. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { all, Every, folder, fresh, handlers, none, one, opening, P, plain, rows, sleep, State, Step, Texts, until, Zero } from "../kit.ts"

const Id = fresh(Schema.String, "never")

describe("a read during construction", () => {
  it("B1: of a state that is being renamed gives the fresh value, in silence, though the rename was declared", async () => {
    const dir = folder()
    const a = await one(dir, P, plain())
    await a.tell("save", { text: "milk" })
    await a.kill()
    const read: Array<unknown> = []
    const renamed = P.toLayer(Effect.gen(function*() {
      const cards = yield* State.make("cards", Texts, { renamedFrom: ["texts"] })
      read.push(yield* State.get(cards))
      return { ...handlers(cards), ...none }
    }) as any) as any
    const b = await one(dir, P, renamed)
    expect(await all(b)).toEqual(["milk"])
    await b.kill()
    await one(dir, P, renamed)
    expect(read).toEqual([[], ["milk"]]) // the first start read "nothing was ever saved"
  })

  it("B2: of a fresh value that is not a constant gives another value than the one that is saved", async () => {
    const Made = Schema.String.pipe(Schema.withConstructorDefault(Effect.sync(() => crypto.randomUUID())))
    let read = ""
    const layer = P.toLayer(Effect.gen(function*() {
      const id = yield* State.make("install-id", Made)
      read = yield* State.get(id)
      return { ...none, save: () => Effect.void, all: () => Effect.flatMap(State.get(id), (id) => P.emit("all", { texts: [id] })) }
    }) as any) as any
    const copy = await one(folder(), P, layer)
    expect((await all(copy))[0]).not.toBe(read)
  })

  it("B3: a timer as the study writes it does its outside work again when it is renamed with care, if construction waits for anything after it", async () => {
    let calls = 0
    const work = Effect.sync(() => void calls++)
    const dir = folder()
    const a = await one(dir, P, plain(Every.make("scan", "1 hour", work)))
    await until(() => rows(dir, "steps/p").some(({ type }) => type === "own"))
    await a.kill()
    const b = await one(dir, P, plain(Every.make("scan", "1 hour", work)))
    await sleep(50)
    expect(calls).toBe(1) // not due for an hour
    await b.kill()
    // Every has no `renamedFrom`, so this is its own code with one passed on, as Sequence does it.
    const renamed = Effect.gen(function*() {
      const nextRun = yield* State.make("look/next-run", fresh(Schema.Finite, 0), { reversible: false, renamedFrom: ["scan/next-run"] })
      yield* Effect.gen(function*() {
        const wait = (yield* State.get(nextRun)) - Date.now()
        if (wait > 0) yield* Effect.sleep(wait)
        yield* work
        yield* Step.run(State.set(nextRun, Date.now() + 3_600_000))
      }).pipe(Effect.forever, Effect.forkScoped)
    })
    await one(dir, P, plain(Effect.andThen(renamed, Effect.sleep("5 millis")))) // a call to a host service, say
    await sleep(50)
    expect(calls).toBe(2)
  })
})

describe("a step during construction", () => {
  it("B4: `Step.run` in the body, not forked, compiles and hangs the start for ever, with nothing said", async () => {
    const layer = plain(Step.run(Effect.void))
    const race = await Promise.race([opening(folder(), layer), sleep(1000).then(() => "still waiting")])
    expect(race).toBe("still waiting")
  })
})

describe("a look and then a claim", () => {
  it("B5: a copy whose construction takes longer than the gap between two messages never gets in, and constructs again and again", async () => {
    const dir = folder()
    const old = await one(dir, P, plain())
    let busy = true
    const traffic = (async () => { while (busy) { await old.tell("save", { text: "x" }); await sleep(5) } })()
    let constructions = 0
    const next = one(dir, P, plain(Effect.andThen(Effect.sync(() => void constructions++), Effect.sleep("30 millis"))))
    const race = await Promise.race([next.then(() => "opened"), sleep(3000).then(() => "still waiting")])
    expect(race).toBe("still waiting")
    expect(constructions).toBeGreaterThan(30)
    busy = false // the traffic stops, and only then it opens
    await traffic
    await next
  })
})

describe("the set of names is closed at a moment, and not by the code", () => {
  it("B6: a state made in forked work is known or not by who is faster. The same code is then refused at a later start", async () => {
    let slow = 20
    const racing = plain(Effect.gen(function*() {
      yield* Effect.forkScoped(Effect.andThen(Effect.sleep("5 millis"), State.make("lazy", Zero)))
      yield* Effect.suspend(() => Effect.sleep(slow))
    }))
    const dir = folder()
    expect(await opening(dir, racing)).toBe("opened")
    slow = 0
    expect(await opening(dir, racing)).toEqual([`no state is named "lazy", and one is saved`])
  })
})
