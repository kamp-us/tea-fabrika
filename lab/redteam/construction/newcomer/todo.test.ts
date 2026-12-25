import { Clock, Effect, Exit, Layer } from "effect"
import { expect, it } from "vitest"
import { Program, State } from "../../../findings/construction/kalfa/index.ts"
import * as Undo from "../../../findings/construction/lib/Undo.ts"
import { folder, one, rows } from "../../../findings/construction/test/support.ts"
import { Item, Items, layer, type Options, Todo } from "./Todo.ts"

/** A clock the test moves by hand. Only the time it tells is fake: sleeps are real. */
const clockAt = (start: number) => {
  let now = start
  const real = Effect.runSync(Clock.clockWith(Effect.succeed))
  const clock: Clock.Clock = Object.assign(Object.create(real), {
    currentTimeMillisUnsafe: () => now,
    currentTimeMillis: Effect.sync(() => now)
  })
  return { layer: Layer.succeed(Clock.Clock, clock), pass: (ms: number) => void (now += ms) }
}
const open = (dir: string, options: Options = {}, extra = clockAt(1000).layer) => one(dir, Todo, layer(options), { extra })
const seeded = async (dir: string, count: number) => {
  const a = await open(dir, { limit: count })
  for (let n = 1; n <= count; n++) await a.tell("add", { text: `todo ${n}` })
  await a.stop()
}
/** What each step changed in one state, as the file has it. */
const saved = (dir: string, state: string) =>
  rows(dir, "steps/p").flatMap(({ body }) => (body.changes ?? []).filter((change: any) => change.state === state).map(({ patch }: any) => patch))

it("adds, finishes, lists and says what is missing", async () => {
  const a = await open(folder())
  expect(await a.tell("add", { text: "milk" })).toEqual([{ _tag: "added", item: { id: 1, text: "milk", done: false } }])
  expect(await a.tell("done", { id: 1 })).toEqual([{ _tag: "finished", item: { id: 1, text: "milk", done: true } }])
  expect(await a.tell("done", { id: 9 })).toEqual([{ _tag: "missing", id: 9 }])
  expect(await a.tell("list")).toEqual([{ _tag: "listed", items: [{ id: 1, text: "milk", done: true }] }])
})

it("undo takes back an add, and gives back neither its id nor its place in the limit", async () => {
  const a = await open(folder(), { limit: 2 })
  await a.tell("add", { text: "one" })
  expect(await a.tell("undo")).toEqual([{ _tag: "undone", states: ["items"] }])
  expect(await a.tell("add", { text: "two" })).toMatchObject([{ _tag: "added", item: { id: 2 } }])
  expect(await a.tell("add", { text: "three" })).toEqual([{ _tag: "tooMany", text: "three" }])
  await a.tell("undo")
  expect(await a.tell("redo")).toEqual([{ _tag: "redone", states: ["items"] }])
  expect(await a.tell("list")).toMatchObject([{ items: [{ id: 2, text: "two" }] }])
})

it("the limit holds across a restart and ends with the window", async () => {
  const dir = folder()
  const clock = clockAt(1000)
  const a = await open(dir, { limit: 1, window: "1 minute" }, clock.layer)
  await a.tell("add", { text: "one" })
  await a.kill()
  const b = await open(dir, { limit: 1, window: "1 minute" }, clock.layer)
  clock.pass(59_999)
  expect(await b.tell("add", { text: "two" })).toMatchObject([{ _tag: "tooMany" }])
  clock.pass(1)
  expect(await b.tell("add", { text: "two" })).toMatchObject([{ _tag: "added", item: { id: 2 } }])
})

it("tags can be turned on, off and on again over one process", async () => {
  const dir = folder()
  const plain = await open(dir)
  await plain.tell("add", { text: "before #unseen" })
  await plain.stop()

  const on = await open(dir, { tags: true })
  await on.tell("add", { text: "buy #milk and #eggs" })
  await on.stop()

  const off = await open(dir)
  await off.tell("add", { text: "again #unseen" })
  expect(await off.tell("list")).toMatchObject([{ items: [{ id: 1 }, { id: 2 }, { id: 3 }] }])
  // Undo of the add from when the option was on.
  await off.tell("undo")
  expect(await off.tell("undo")).toEqual([{ _tag: "undone", states: ["items"] }])
  await off.stop()

  const again = await open(dir, { tags: true })
  await again.tell("add", { text: "#milk #tea" })
  // The new word lands after the two old ones, so they were kept.
  expect(saved(dir, "tags")).toEqual([
    { set: [] },
    { ops: [{ op: "add", path: "/0", value: "#milk" }, { op: "add", path: "/1", value: "#eggs" }] },
    { ops: [{ op: "add", path: "/2", value: "#tea" }] }
  ])
})

it("shows why the tags are not reversible: undo is stuck on a step that changed a retired state", async () => {
  const Small = Program.make("small", { inputs: { add: {}, ...Undo.inputs }, events: Undo.events })
  const small = (extra: boolean) =>
    Small.toLayer(Effect.gen(function*() {
      const undo = yield* Undo.make()
      const items = yield* State.make("items", Items)
      const more = extra ? yield* State.make("more", Items) : yield* State.retire("more")
      const put = State.update(items, (all) => [...all, new Item({ id: 1, text: "x", done: false })])
      return undo.around({
        add: () => more === undefined ? put : Effect.andThen(put, State.set(more, [new Item({ id: 1, text: "x", done: false })]))
      })
    }))
  const dir = folder()
  const on = await one(dir, Small, small(true))
  await on.tell("add")
  await on.stop()
  const off = await one(dir, Small, small(false))
  for (const _ of [1, 2]) {
    const exit = await off.exit("undo")
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain("unknown:more")
  }
})

it("done over 500 saved todos changes one of them, and saves only that", async () => {
  const dir = folder()
  await seeded(dir, 500)
  const a = await open(dir)
  expect(await a.tell("done", { id: 250 })).toEqual([{ _tag: "finished", item: { id: 250, text: "todo 250", done: true } }])
  const [{ items }] = await a.tell("list")
  expect(items).toHaveLength(500)
  expect(items.filter((item: Item) => item.done).map((item: Item) => item.id)).toEqual([250])
  expect(saved(dir, "items").at(-1)).toEqual({ ops: [{ op: "replace", path: "/249/done", value: true }] })
  expect(await a.tell("undo")).toEqual([{ _tag: "undone", states: ["items"] }])
  expect(saved(dir, "items").at(-1)).toEqual({ ops: [{ op: "replace", path: "/249/done", value: false }] })
}, 30_000)
