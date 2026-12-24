/**
 * Why the kernel had to change. Each fact is shown twice: on the kernel as it was (`lab/findings/reading/kalfa`), where a
 * library cannot make it, and on this one.
 */
import { Context, Effect, Exit, Layer, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import * as Old from "../../../findings/reading/kalfa/index.ts"
import * as OldEvery from "../../../findings/reading/lib/Every.ts"
import * as New from "../kalfa/index.ts"
import * as Every from "../lib/Every.ts"
import { Disk, makeHost, run, settle } from "./host.ts"

const oldStore = (lines: Map<string, Array<string>>) =>
  Layer.succeed(Old.Journal.Journal, {
    read: (process) => Effect.sync(() => [...(lines.get(process) ?? [])]),
    append: (process, line) => Effect.sync(() => void lines.set(process, [...(lines.get(process) ?? []), line]))
  })

describe("1. a last step", () => {
  // The best a library can do: a saved flag, and a middleware that refuses every message once it is set.
  it("BEFORE: a library refuses messages after the end, and work beside the handlers still keeps steps after it", () =>
    run(Effect.gen(function*() {
      const { Middleware, Process, Program, State, Step } = Old
      const ended = State.make("ended", { schema: Schema.Boolean, defaultValue: () => false })
      class Over extends Middleware.Service<Over>()("lab/Over", { error: Schema.Literal("over") }) {}
      const Ticker = Program.make("ticker", { inputs: { done: {} }, events: { ticked: {} } }).pipe(Program.middleware(Over))
      const layer = Ticker.toLayer(Effect.gen(function*() {
        yield* OldEvery.make("tick", "1 second", Step.run(Ticker.emit("ticked", {})))
        return Ticker.of({ done: () => State.set(ended, true) })
      })).pipe(Layer.provide(Layer.succeed(Over, (step) =>
        Effect.andThen(Effect.flatMap(State.get(ended), (over) => over ? Effect.fail("over" as const) : Effect.void), step))))
      const lines = new Map<string, Array<string>>()
      yield* Effect.gen(function*() {
        const ticker = yield* Process.make(Ticker, { id: "t" })
        yield* settle
        yield* ticker.send("done", {})
        expect(yield* Effect.flip(ticker.send("done", {}))).toBe("over")
        const at = lines.get("t")!.length
        yield* TestClock.adjust("3 seconds")
        yield* settle
        expect(lines.get("t")!.slice(at).some((line) => line.includes("ticked"))).toBe(true)
      }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(layer, oldStore(lines))))
    })))

  it("NOW: nothing is kept after it, not beside the handlers and not by the next host", () =>
    run(Effect.gen(function*() {
      const { Process, Program, Step } = New
      const Ticker = Program.make("ticker", { inputs: { done: {} }, events: { ticked: {} } })
      let built = 0
      const layer = Ticker.toLayer(Effect.gen(function*() {
        built++
        yield* Every.make("tick", "1 second", Step.run(Ticker.emit("ticked", {})))
        return Ticker.of({ done: () => Step.last })
      }))
      const disk = new Disk()
      const life = (first: boolean) =>
        Effect.gen(function*() {
          const ticker = yield* Process.make(Ticker, { id: "t" })
          yield* settle
          if (first) yield* ticker.send("done", {}, { id: "1" })
          expect(yield* ticker.send("done", {}, { id: "1" })).toEqual([]) // a repeat still gets its answer
          expect(yield* Effect.flip(ticker.send("done", {}))).toMatchObject({ _tag: "Ended" })
          yield* TestClock.adjust("3 seconds")
          yield* settle
          expect(disk.lines("t").at(-1).last).toBe(true)
        }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(layer, makeHost(disk).journal), { local: true }))
      yield* life(true)
      const size = disk.lines("t").length
      yield* life(false)
      expect([disk.lines("t").length, built]).toEqual([size, 1])
    })))
})

describe("2. a line lands only where its writer thinks", () => {
  it("BEFORE: two copies of one process both go on, and a value that both said is gone", () =>
    run(Effect.gen(function*() {
      const { Process, Program, State } = Old
      const n = State.make("n", { schema: Schema.Int, defaultValue: () => 0 })
      const Counter = Program.make("counter", { inputs: { add: {} }, events: { now: { n: Schema.Int } } })
      const layer = Counter.toLayer({
        add: () => Effect.flatMap(State.updateAndGet(n, (n) => n + 1), (n) => Counter.emit("now", { n }))
      })
      yield* Effect.gen(function*() {
        const one = yield* Process.make(Counter, { id: "c" })
        const two = yield* Process.make(Counter, { id: "c" })
        expect(yield* one.send("add", {})).toEqual([{ _tag: "now", n: 1 }])
        expect(yield* two.send("add", {})).toEqual([{ _tag: "now", n: 1 }]) // two inputs, one count
      }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(layer, oldStore(new Map()))))
    })))

  it("NOW: the newest open owns it, and the older copy's next step is refused by the store", () =>
    run(Effect.gen(function*() {
      const { Process, Program, State } = New
      const n = State.make("n", { schema: Schema.Int, defaultValue: () => 0 })
      const Counter = Program.make("counter", { inputs: { add: {} }, events: { now: { n: Schema.Int } } })
      const layer = Counter.toLayer({
        add: () => Effect.flatMap(State.updateAndGet(n, (n) => n + 1), (n) => Counter.emit("now", { n }))
      })
      yield* Effect.gen(function*() {
        const one = yield* Process.make(Counter, { id: "c" })
        const two = yield* Process.make(Counter, { id: "c" })
        expect(yield* Effect.flip(one.send("add", {}))).toMatchObject({ _tag: "TakenOver" })
        expect(yield* two.send("add", {})).toEqual([{ _tag: "now", n: 1 }])
      }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(layer, New.Journal.layerMemory)))
    })))
})

describe("3. what a process saved can be read while nobody runs it", () => {
  it("BEFORE: the only way to read is to run, and running it works and writes", () =>
    run(Effect.gen(function*() {
      const { Process, Program, Step } = Old
      const Ticker = Program.make("ticker", { inputs: {}, events: { ticked: {} } })
      const layer = Ticker.toLayer(Effect.gen(function*() {
        yield* OldEvery.make("tick", "1 second", Step.run(Ticker.emit("ticked", {})))
        return {}
      }))
      const lines = new Map<string, Array<string>>()
      yield* Effect.gen(function*() {
        const scope = yield* Scope.make()
        yield* Process.make(Ticker, { id: "t" }).pipe(Scope.provide(scope))
        yield* settle
        yield* Scope.close(scope, Exit.void)
        const size = lines.get("t")!.length
        yield* TestClock.adjust("1 minute")
        yield* Process.make(Ticker, { id: "t" })
        yield* settle
        expect(lines.get("t")!.length).toBeGreaterThan(size)
      }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(layer, oldStore(lines))))
    })))

  it("NOW: `Process.saved` needs no handler and writes nothing", () =>
    run(Effect.gen(function*() {
      const { Process, Program, State } = New
      const n = State.make("n", { schema: Schema.Int, defaultValue: () => 0 })
      const Counter = Program.make("counter", { inputs: { add: {} }, events: { added: {} } })
      const disk = new Disk()
      const { journal } = makeHost(disk)
      yield* Effect.gen(function*() {
        const counter = yield* Process.make(Counter, { id: "c" })
        yield* counter.send("add", {}, { id: "1" })
      }).pipe(Effect.scoped, Effect.provide(Counter.toLayer({
        add: () => Effect.andThen(State.update(n, (n) => n + 1), Counter.emit("added", {}))
      }).pipe(Layer.provideMerge(journal))))
      const size = disk.lines("c").length
      const saved = yield* Process.saved(Counter, { id: "c" }).pipe(Effect.provide(journal)) // no layer of the program
      expect([yield* saved.query(State.get(n)), saved.events, saved.handled, saved.ended]).toEqual([1, [{ _tag: "added" }], 1, false])
      expect(disk.lines("c").length).toBe(size)
    })))
})

describe("4. a handler may emit the events of a library that is merged into its program", () => {
  it("types", () => {
    const oldLibrary = Old.Program.make("library", { inputs: {}, events: { asked: {} } })
    const oldProgram = Old.Program.make("program", { inputs: { go: {} } }).pipe(Old.Program.merge(oldLibrary))
    const oldLayer = oldProgram.toLayer({ go: () => oldLibrary.emit("asked", {}) })
    // @ts-expect-error BEFORE: `Running<"library">` stays a requirement that nothing can provide.
    const before: Layer.Layer<never, never, Old.Program.Implementation<"library">> = oldLayer

    const library = New.Program.make("library", { inputs: {}, events: { asked: {} } })
    const program = New.Program.make("program", { inputs: { go: {} } }).pipe(New.Program.merge(library))
    const now: Layer.Layer<never, never, New.Program.Implementation<"library">> = program.toLayer({
      go: () => library.emit("asked", {})
    })
    const alone = New.Program.make("alone", { inputs: { go: {} } })
    // @ts-expect-error A program that did not merge the library still cannot.
    const other: Layer.Layer<never> = alone.toLayer({ go: () => library.emit("asked", {}) })
    void [before, now, other, Context]
  })
})
