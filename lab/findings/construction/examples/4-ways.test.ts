/**
 * Shows: nine other ways a kernel might learn a program's names, each cut down to the smallest case that fails or the price it has.
 * A test named CANNOT passes while the failure is there. The way that works is `4-construction.test.ts`.
 */
import { Context, Effect, Layer, Schema } from "effect"
import { describe, expect, expectTypeOf, it } from "vitest"

import { Program, State } from "../../../candidates/ledger/kalfa/index.ts"
import { folder, one } from "../../../candidates/ledger/test/support.ts"

/** What a kernel can say at the start, once it has names: the first two checks. */
const check = (names: ReadonlyArray<string>, saved: ReadonlyArray<string>) => [
  ...names.filter((name, i) => names.indexOf(name) !== i).map((name) => `clash: ${name}`),
  ...saved.filter((name) => !names.includes(name)).map((name) => `unknown: ${name}`)
]
const number = { schema: Schema.Int, defaultValue: () => 0 }

describe("1. states beside the program, and nothing more (today's product, the reading study, the ledger candidate)", () => {
  const P = Program.make("p", { inputs: { a: {}, b: {} }, events: { is: { n: Schema.Int } } })
  const add = (state: State.State<number>) => () => Effect.flatMap(State.updateAndGet(state, (n) => n + 1), (n) => P.emit("is", { n }))

  it("CANNOT: a handler is a closed function, so a clash is met only when both were used, and two lives can share the value", async () => {
    const dir = folder()
    const both = P.toLayer({ a: add(State.make("count", number)), b: add(State.make("count", number)) })
    const first = await one(dir, P, both)
    await first.tell("a")
    await first.kill()
    expect(await (await one(dir, P, both)).tell("b")).toMatchObject([{ n: 2 }]) // b counts on from a's number.
  })

  it("CANNOT: a renamed state reads as fresh", async () => {
    const dir = folder()
    const named = (name: string) => P.toLayer({ a: add(State.make(name, number)), b: () => Effect.void })
    const first = await one(dir, P, named("count"))
    await first.tell("a")
    await first.kill()
    expect(await (await one(dir, P, named("total"))).tell("a")).toMatchObject([{ n: 1 }])
  })
})

describe("2. run each handler once with a stub, and note what it touches", () => {
  it("CANNOT: a branch that was not taken hides its state", () => {
    const touched: Array<string> = []
    const touch = (name: string) => void touched.push(name)
    const save = (text: string) => {
      touch("notes")
      if (text.startsWith("#")) touch("tags")
    }
    save("")
    expect(check(touched, ["notes", "tags"])).toEqual(["unknown: tags"]) // A false alarm on good code and good data.
  })
})

describe("3. from the types alone, as a state shows on today's program's type", () => {
  interface State<Name extends string, A> { readonly _: (_: [Name, A]) => [Name, A] }
  type NamesOf<R> = R extends State<infer Name, any> ? Name : never
  const make = <const Name extends string, A>(name: Name, _first: A) => Effect.succeed(name) as unknown as Effect.Effect<A, never, State<Name, A>>
  const step = Effect.andThen(make("notes", [""]), make("count", 0))

  it("WORKS AT A PRICE: the compiler has the names and the running program has none. It can only demand that they are written again", () => {
    expectTypeOf<NamesOf<Effect.Services<typeof step>>>().toEqualTypeOf<"notes" | "count">()
    const start = <R>(_: Effect.Effect<any, any, R>, uses: Record<NamesOf<R>, true>) => Object.keys(uses)
    expect(start(step, { notes: true, count: true })).toEqual(["notes", "count"])
    // @ts-expect-error: a name is missing
    start(step, { notes: true })
  })

  it("CANNOT: two libraries with one name and one value type are one type, so the clash is not to be seen", () => {
    const two = Effect.andThen(make("count", 0), make("count", 0))
    expectTypeOf<Effect.Services<typeof two>>().toEqualTypeOf<State<"count", number>>()
  })
})

describe("4. one registry for the whole running program, filled as modules load", () => {
  it("CANNOT: it does not know whose state it is. Two good programs that both keep notes clash", () => {
    const registry: Array<string> = []
    const make = (name: string) => void registry.push(name)
    make("notes") // Notes keeps its notes.
    make("notes") // Brief, another program in the same Node process, keeps those it heard of.
    expect(check(registry, ["notes"])).toEqual(["clash: notes"])
  })
})

describe("5. a state made through its owner: `const notes = Notes.state(\"notes\")`, beside the program", () => {
  const owner = () => {
    const names: Array<string> = []
    let started = false
    return {
      state: (name: string) => {
        if (started) throw new Error(`"${name}" was made after its program started`)
        names.push(name)
      },
      start: (saved: ReadonlyArray<string>) => ((started = true), check(names, saved))
    }
  }
  it("WORKS AT A PRICE: declaring changes the program value, so a module that loads late breaks a program that had started", () => {
    const Notes = owner()
    Notes.state("notes")
    Notes.state("@kalfa/undo/stacks") // Undo.make(Notes): each library must be told its owner too.
    expect(Notes.start(["notes"])).toEqual([])
    expect(() => Notes.state("tags")).toThrow(/after its program started/) // `await import("./tags.ts")`
    const later = owner()
    later.state("notes")
    expect(later.start(["notes", "tags"])).toEqual(["unknown: tags"]) // Loud too, but it depends on which file was loaded first.
  })
})

describe("6. a layer for each state, whose construction registers it", () => {
  class Registry extends Context.Service<Registry, { readonly names: Array<string> }>()("Registry") {}
  const state = <const Name extends string>(name: Name) => {
    interface Has { readonly has: Name }
    const key = Context.Service<Has, string>(`state/${name}`)
    return { get: Effect.map(key, (name) => name), layer: Layer.effect(key, Registry.use(({ names }) => Effect.sync(() => (names.push(name), name)))) }
  }
  const build = <A>(layer: Layer.Layer<A, never, Registry>) => {
    const names: Array<string> = []
    Effect.runSync(Effect.scoped(Layer.build(Layer.provide(layer, Layer.succeed(Registry, { names })))))
    return names
  }
  it("WORKS AT A PRICE: a missing one does not compile and a clash is found, but each state is written twice, once to use and once to provide", () => {
    const [notes, count] = [state("notes"), state("count")]
    const program = Effect.andThen(notes.get, count.get)
    const start = (_: Effect.Effect<unknown, never, never>) => undefined
    start(program.pipe(Effect.provide(Layer.mergeAll(notes.layer, count.layer).pipe(Layer.provide(Layer.succeed(Registry, { names: [] })))))) // the second list
    // @ts-expect-error: count is not provided
    start(program.pipe(Effect.provide(notes.layer.pipe(Layer.provide(Layer.succeed(Registry, { names: [] }))))))
    expect(check(build(Layer.mergeAll(notes.layer, count.layer, state("count").layer)), [])).toEqual(["clash: count"])
    // One layer that two users share is built once, so it is no clash. Effect gives that.
    expect(check(build(Layer.mergeAll(count.layer, count.layer)), [])).toEqual([])
  })
})

describe("7. a library that takes the program: `Undo.of(Notes)`", () => {
  it("CANNOT, alone: it brings its own names, and the program inside is as closed as before", () => {
    const Notes = { names: [] as ReadonlyArray<string>, save: () => "touches notes" }
    const of = (program: typeof Notes) => ({ ...program, names: [...program.names, "@kalfa/undo/stacks"] })
    expect(check(of(Notes).names, ["notes", "@kalfa/undo/stacks"])).toEqual(["unknown: notes"])
  })
})

describe("8. library values handed to the program: `Program.make({ libraries: [undo, ids] })`", () => {
  it("WORKS AT A PRICE: it is the list again, in larger pieces. One that is used and not handed over is not seen", () => {
    const ids = { names: ["note-ids/next"], next: () => "used" }
    const undo = { names: ["@kalfa/undo/stacks"] }
    const program = { own: ["notes"], libraries: [undo], save: () => ids.next() }
    const names = [...program.own, ...program.libraries.flatMap(({ names }) => names)]
    expect(program.save()).toBe("used")
    expect(check(names, ["notes", "note-ids/next", "@kalfa/undo/stacks"])).toEqual(["unknown: note-ids/next"])
  })
})

describe("9. no names at the start: each name is saved with its owner at the first write", () => {
  /** What is on record: a name, and which library made it. */
  const touch = (record: Map<string, string>, name: string, owner: string) => {
    const known = record.get(name)
    if (known !== undefined && known !== owner) return `clash: ${name} is ${known}'s`
    record.set(name, owner)
    return "ok"
  }
  it("WORKS FOR ONE CHECK: a clash is refused before the second library's first write, also in a later life", () => {
    const record = new Map<string, string>()
    expect(touch(record, "count", "counter")).toBe("ok")
    const reopened = new Map(record)
    expect(touch(reopened, "count", "tally")).toBe("clash: count is counter's")
  })
  it("CANNOT do the second check: at the first touch of `cards`, `notes` may be lost or only not touched yet", () => {
    const renamed = new Map([["notes", "app"]])
    const grown = new Map([["notes", "app"]])
    // One program renamed notes to cards. The other still has notes, and cards is new. The kernel sees the same thing.
    expect([touch(renamed, "cards", "app"), [...renamed]]).toEqual([touch(grown, "cards", "app"), [...grown]])
  })
})
