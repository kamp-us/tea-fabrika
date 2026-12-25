/**
 * Shows: a library that owns its schema and its private undo is made while the program is constructed, and that alone gives
 * the kernel every name before the first step. The three checks stop the start, with nothing written. There is no list.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"

import { Array, Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"

import { Program, State } from "../kalfa/index.ts"
import * as Undo from "../lib/Undo.ts"
import { Notes, NotesLayer } from "../programs/Notes.ts"
import { folder, one, rows } from "../test/support.ts"

const Texts = Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([])))
const Zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))

const P = Program.make("p", { inputs: { save: { text: Schema.String } } })
/** A program that makes what `made` says, and saves texts in what it returns. */
const program = <E, R>(made: Effect.Effect<State.State<ReadonlyArray<string>>, E, R>) =>
  P.toLayer(Effect.map(made as Effect.Effect<State.State<ReadonlyArray<string>>>, (texts) => ({
    save: ({ text }: { readonly text: string }) => State.update(texts, Array.append(text))
  })))
const texts = State.make("texts", Texts)
const seeded = async (layer = program(texts)) => {
  const dir = folder()
  const p = await one(dir, P, layer)
  await p.tell("save", { text: "milk" })
  await p.kill()
  return dir
}
/** Starts the process, expects a refusal that wrote nothing, and gives the reasons. */
const refused = async (dir: string, layer: ReturnType<typeof program>) => {
  const held = () => (existsSync(join(dir, "ledger.db")) ? rows(dir, "") : [])
  const before = held()
  const error = await one(dir, P, layer).then(() => { throw new Error("it was opened") }, (error) => error)
  expect(held()).toEqual(before)
  return error.problems
}

describe("the names come from construction", () => {
  it("Notes names no state of its libraries, and all three are on record at the open, before any step", async () => {
    const dir = folder()
    await one(dir, Notes, NotesLayer)
    expect(rows(dir, "steps/p").map(({ body, type }) => [type, body.changes])).toEqual([["opened", [
      { state: "notes", patch: { set: [] } },
      { state: "note-ids/next", patch: { set: 1 } },
      { state: "@kalfa/undo/stacks", patch: { set: { done: [], undone: [] } } }
    ]]])
  })
})

describe("check 1: two states with one name", () => {
  /** Two libraries that never heard of each other, and picked one name. */
  const Counter = { make: () => State.make("count", Zero) }
  const Tally = { make: () => State.make("count", Zero) }

  it("is refused at every start, though the two are never touched in one step", async () => {
    const both = program(Effect.andThen(Counter.make(), Effect.andThen(Tally.make(), texts)))
    const dir = folder()
    for (let start = 0; start < 2; start++) expect(await refused(dir, both)).toEqual([`two states are named "count"`])
    expect(rows(dir, "")).toEqual([])
  })

  it("one library made twice is two states with one name too", async () => {
    const twice = program(Effect.andThen(Undo.make(), Effect.andThen(Undo.make(), texts)))
    expect(await refused(folder(), twice)).toEqual([`two states are named "@kalfa/undo/stacks"`])
  })
})

describe("check 2: a saved name that nobody has", () => {
  it("a library that was taken out is refused, by its private name, until the program says it is gone on purpose", async () => {
    const dir = await seeded(program(Effect.andThen(Undo.make(), texts)))
    expect(await refused(dir, program(texts))).toEqual([`no state is named "@kalfa/undo/stacks", and one is saved`])
    const p = await one(dir, P, program(Effect.andThen(State.retire("@kalfa/undo/stacks"), texts)))
    await p.tell("save", { text: "bread" })
  })

  it("a state made only on some starts is refused on the others. It is loud, and it is not lost", async () => {
    const made = (beta: boolean) => program(Effect.andThen(beta ? State.make("beta", Zero) : Effect.void, texts))
    const dir = await seeded(made(true))
    expect(await refused(dir, made(false))).toEqual([`no state is named "beta", and one is saved`])
    await one(dir, P, made(true))
  })

  it("one state for each key: the family has every name below its own, and nobody else may take one there", async () => {
    const family = Effect.map(State.family("list", Texts), (list) => list("shopping"))
    const dir = await seeded(program(family))
    expect(rows(dir, "steps/p").at(-1)!.body.changes[0].state).toBe("list/shopping")
    await (await one(dir, P, program(family))).kill()
    expect(await refused(dir, program(texts))).toEqual([`no state is named "list/shopping", and one is saved`])
    expect(await refused(dir, program(Effect.andThen(State.make("list/other", Zero), family)))).toEqual([`"list/other" is inside the family "list/"`])
  })
})

describe("check 3: saved data this code would drop", () => {
  it("old code is refused at the start when newer code saved a field it does not know, and the field stays", async () => {
    const list = (fields: { readonly [field: string]: typeof Schema.String }, add: object) => {
      const Items = Schema.Array(Schema.Struct(fields)).pipe(Schema.withConstructorDefault(Effect.succeed([])))
      return P.toLayer(Effect.map(State.make("items", Items), (items) => ({
        save: ({ text }: { readonly text: string }) => State.update(items, (all) => [...all, { text, ...add }] as never)
      })))
    }
    const old = list({ text: Schema.String }, {})
    const newer = list({ text: Schema.String, color: Schema.String }, { color: "red" })
    const dir = await seeded(newer)
    expect(await refused(dir, old)).toEqual([expect.stringMatching(/the saved value of "items" does not fit its schema[^]*color/)])
    await one(dir, P, newer)
  })

  it("CANNOT: a union with the old shape first reads newer data well and drops the field when it writes. A list would not see it either", async () => {
    const Old = Schema.Struct({ text: Schema.String })
    const New = Schema.Struct({ text: Schema.String, color: Schema.String })
    const list = <S extends Schema.Codec<any, any>>(item: S, add: object) =>
      P.toLayer(Effect.map(State.make("items", Schema.Array(item).pipe(Schema.withConstructorDefault(Effect.succeed([] as never)))), (items) => ({
        save: ({ text }: { readonly text: string }) => State.update(items as State.State<any>, (all) => [...all, { text, ...add }])
      })))
    const dir = await seeded(list(New, { color: "red" }))
    const p = await one(dir, P, list(Schema.Union([Old, New]), {}))
    await p.tell("save", { text: "bread" })
    await p.kill()
    await expect(one(dir, P, list(New, { color: "red" }))).rejects.toMatchObject({ problems: [expect.stringMatching(/Missing key[^]*color/)] })
  })
})

describe("what goes round construction", () => {
  it("a state made inside a handler does not compile where the program is started", () => {
    const late = P.toLayer({ save: () => Effect.asVoid(State.make("late", Zero)) })
    // @ts-expect-error: `Self` is there only while the program is constructed
    const start = () => one(folder(), P, late)
    expect(start).toBeTypeOf("function")
  })

  it("forced past the compiler, it is a defect that keeps nothing. So is a state of another process", async () => {
    const dir = folder()
    const late = await one(dir, P, P.toLayer({ save: () => Effect.asVoid(State.make("late", Zero)) }) as never)
    expect(String(await late.exit("save", { text: "" }))).toMatch(/Service not found: .*Self/)

    let leaked: State.State<number> | undefined
    await one(folder(), P, program(Effect.andThen(Effect.tap(State.make("n", Zero), (n) => Effect.sync(() => (leaked = n))), texts)))
    const other = await one(folder(), P, P.toLayer(Effect.as(State.make("n", Zero), { save: () => State.set(leaked!, 5) })))
    expect(String(await other.exit("save", { text: "" }))).toMatch(/was not made while this process was constructed/)
  })

  it("undo made and not put around the handlers does not compile: `undo` and `redo` have no handler", () => {
    const Undoable = Program.make("u", { inputs: { save: {}, ...Undo.inputs } })
    // @ts-expect-error: `undo` and `redo` are missing
    const forgotten = Undoable.toLayer(Effect.as(Undo.make(), { save: () => Effect.void }))
    const given = Undoable.toLayer(Effect.map(Undo.make(), (undo) => undo.around({ save: () => Effect.void })))
    expect([forgotten, given].length).toBe(2)
  })
})
