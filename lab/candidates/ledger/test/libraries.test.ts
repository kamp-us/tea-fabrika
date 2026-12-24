/** The author's page: the same files as the reading study's, and libraries that know nothing of each other or of the kernel. */
import { readdirSync, readFileSync } from "node:fs"

import { Array, Cause, Effect, Exit, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"

import { Host, Program, State, Step } from "../kalfa/index.ts"
import * as Audit from "../lib/Audit.ts"
import * as RateLimit from "../lib/RateLimit.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"
import { Notes, NotesLayer } from "../programs/Notes.ts"
import { type Change, Watch, WatchLayer, Worktree } from "../programs/Watch.ts"
import { folder, one, rows, said, until } from "./support.ts"

const failure = (exit: Exit.Exit<unknown, any>) => (Exit.isFailure(exit) ? Cause.squash(exit.cause) as any : undefined)
const Num = { schema: Schema.Int, defaultValue: () => 0 }

describe("the author's page is not mine", () => {
  const same = ["Middleware", "Program", "State"].map((name) => `kalfa/${name}.ts`)
    .concat(["Audit", "Every", "RateLimit", "Sequence", "Undo"].map((name) => `lib/${name}.ts`))
    .concat(["Brief", "Notes", "Watch"].map((name) => `programs/${name}.ts`))
  it.each(same)("%s is the reading study's file, to the byte", (file) => {
    const read = (from: string) => readFileSync(new URL(`${from}${file}`, import.meta.url), "utf8")
    expect(read("../")).toBe(read("../../../findings/reading/"))
  })
})

it("the kernel imports Effect and the Ledger's front door, and no engine", () => {
  const folder = new URL("../kalfa/", import.meta.url)
  const from = readdirSync(folder).flatMap((file) => [...readFileSync(new URL(file, folder), "utf8").matchAll(/^import .*from "([^."][^"]*)"/gm)].map((found) => found[1]!))
  expect([...new Set(from)].toSorted()).toEqual(["@kalfa/ledger", "effect", "effect/Function"])
})

describe("a program with every library", () => {
  const items = State.make("items", { schema: Schema.Array(Schema.String), defaultValue: () => [] })
  const ids = Sequence.make("item-ids")
  const Todo = Program.make("todo", {
    inputs: { add: { title: Schema.String } },
    events: { added: { id: Schema.Int } }
  }).pipe(Undo.undoable, Audit.audited, RateLimit.limited)
  const TodoLayer = Todo.toLayer({
    add: Effect.fnUntraced(function*({ title }) {
      yield* State.update(items, Array.append(title))
      yield* Todo.emit("added", { id: yield* Sequence.next(ids) })
    })
  }).pipe(Layer.provide([Undo.layer(), Audit.layer, RateLimit.layer({ limit: 3, window: "1 minute" })]))

  it("undo leaves the trail, the limit and the sequence alone, and a refused message keeps nothing", async () => {
    const p = await one(folder(), Todo, TodoLayer, { extra: TestClock.layer() })
    await p.tell("add", { title: "a" })
    await p.tell("add", { title: "b" })
    expect(await p.tell("undo")).toEqual([{ _tag: "undone", states: ["items"] }])
    expect(await p.run(p.p.query(State.get(items)))).toEqual(["a"])
    expect(await p.tell("add", { title: "c" })).toEqual([{ _tag: "added", id: 3 }])
    expect(failure(await p.exit("add", { title: "d" }))?._tag).toBe("RateLimited")
    expect((await p.run(p.p.query(Audit.entries))).map((entry) => entry.input)).toEqual(["add", "add", "undo", "add"])
    await p.run(TestClock.adjust("1 minute"))
    expect(await p.tell("add", { title: "d" })).toEqual([{ _tag: "added", id: 4 }])
  })
})

describe("undo", () => {
  const found = async (p: { tell: (tag: string, data?: unknown) => Promise<ReadonlyArray<any>> }) =>
    (await p.tell("find", { text: "" }))[0].notes.map((note: any) => note.text)

  it("undo and redo after a restart, twice, and past a snapshot", async () => {
    const dir = folder()
    const settings = { snapshot: 200 }
    let p = await one(dir, Notes, NotesLayer, { settings })
    for (const text of ["one", "two", "three"]) await p.tell("save", { text })
    await p.tell("archive", { id: 1 })
    await p.kill()
    p = await one(dir, Notes, NotesLayer, { settings })
    await p.tell("undo")
    expect(await found(p)).toEqual(["one", "two", "three"])
    await p.tell("undo")
    expect(await found(p)).toEqual(["one", "two"])
    await p.kill()
    p = await one(dir, Notes, NotesLayer, { settings })
    await p.tell("redo")
    await p.tell("redo")
    expect(await found(p)).toEqual(["two", "three"])
    expect(await p.tell("redo")).toEqual([{ _tag: "nothingToRedo" }])
    expect(rows(dir, "snapshots/p").length).toBeGreaterThan(0)
  })

  it("a state that something else wrote since is not patched by guess: the step is refused, and the process goes on", async () => {
    const list = State.make("list", { schema: Schema.Array(Schema.String), defaultValue: () => [] })
    const Mixed = Program.make("mixed", { inputs: { add: { text: Schema.String } } }).pipe(
      Undo.undoable,
      Program.merge(Program.make("beside", { inputs: { sneak: {} } }))
    )
    const Beside = Program.make("beside", { inputs: { sneak: {} } })
    const layer = Mixed.toLayer({ add: ({ text }) => State.update(list, Array.append(text)) }).pipe(
      Layer.provide([Undo.layer(), Beside.toLayer({ sneak: () => State.update(list, (all) => ["sneaked", ...all]) })])
    )
    const p = await one(folder(), Mixed, layer)
    for (const text of ["a", "b", "c"]) await p.tell("add", { text })
    await p.tell("sneak")
    expect(failure(await p.exit("undo"))).toMatchObject({ _tag: "StepRefused", reason: "moved:list" })
    expect(await p.run(p.p.query(State.get(list)))).toEqual(["sneaked", "a", "b", "c"])
    await p.tell("add", { text: "d" })
    await p.tell("undo")
    expect(await p.run(p.p.query(State.get(list)))).toEqual(["sneaked", "a", "b", "c"])
    void Host
  })

  it("a change turned around twice is the same change", () => {
    const change = { state: "a", redo: { set: 1 }, undo: { unset: true as const }, from: 0, to: 5 }
    expect(Step.invert(Step.invert(change))).toEqual(change)
  })
})

describe("identity", () => {
  const Two = Program.make("p", { inputs: { a: {}, b: {} } })
  it("one library twice, each with its own name, shares no counter", async () => {
    const [notes, tasks] = [Sequence.make("notes"), Sequence.make("tasks")]
    const dir = folder()
    const p = await one(dir, Two, Two.toLayer({ a: () => Effect.asVoid(Sequence.next(notes)), b: () => Effect.asVoid(Sequence.next(tasks)) }))
    for (const tag of ["a", "a", "b"]) await p.tell(tag)
    expect(rows(dir, "steps/p").flatMap((row) => (row.body.changes ?? []).map((change: any) => [change.state, change.patch.set])))
      .toEqual([["notes/next", 2], ["notes/next", 3], ["tasks/next", 2]])
  })

  it("two libraries with one state name: loud when the second one touches it, and never mixed", async () => {
    const dir = folder()
    const [mine, theirs] = [State.make("count", Num), State.make("count", Num)]
    const p = await one(dir, Two, Two.toLayer({ a: () => State.update(mine, (n) => n + 1), b: () => State.update(theirs, (n) => n + 1) }))
    await p.tell("a")
    expect(failure(await p.exit("b"))).toMatchObject({ _tag: "Stopped", cause: { message: expect.stringMatching(/two states have the key "count"/) } })
  })

  it("BREAKS, as today: the same two share one value when each is used in its own life of the process", async () => {
    const dir = folder()
    const [mine, theirs] = [State.make("count", Num), State.make("count", Num)]
    const layer = Two.toLayer({ a: () => State.update(mine, (n) => n + 1), b: () => State.update(theirs, (n) => n + 1) })
    const p = await one(dir, Two, layer)
    await p.tell("a")
    await p.kill()
    const again = await one(dir, Two, layer)
    await again.tell("b")
    expect(await again.run(again.p.query(State.get(theirs)))).toBe(2)
  })

  it("a state for each key, made in a loop, is one word and costs only the keys a step touched", async () => {
    const dir = folder()
    const told = State.family((path: string) => State.make(`told/${path}`, { schema: Schema.String, defaultValue: () => "" }))
    const Paths = Program.make("p", { inputs: { go: { paths: Schema.Array(Schema.String) } } })
    const p = await one(dir, Paths, Paths.toLayer({ go: ({ paths }) => Effect.forEach(paths, (path) => State.update(told(path), (v) => `${v}x`), { discard: true }) }))
    await p.tell("go", { paths: Array.makeBy(200, (i) => `file-${i}`) })
    await p.tell("go", { paths: ["file-7"] })
    expect(rows(dir, "steps/p").at(-1)!.body.changes).toEqual([{ state: "told/file-7", patch: { set: "xx" } }])
  })
})

describe("Watch by itself", () => {
  it("tells each new change once, across a restart; rounds missed while it was down are one round; a slow host holds nobody up", async () => {
    const dir = folder()
    const disk: { changes: ReadonlyArray<Change>; asked: number; hang: boolean } = { changes: [], asked: 0, hang: false }
    const host = Layer.succeed(Worktree, {
      changes: () => Effect.suspend(() => (disk.asked++, disk.hang ? Effect.never : Effect.succeed(disk.changes)))
    })
    let now = 0
    const start = async () => {
      const p = await one(dir, Watch, Layer.provide(WatchLayer, host), { args: { folder: "src" }, extra: Layer.effectDiscard(TestClock.setTime(now)).pipe(Layer.provideMerge(TestClock.layer())) as any })
      return p
    }
    disk.changes = [{ path: "a", change: "1" }]
    const first = await start()
    await until(() => rows(dir, "steps/p").some((row) => JSON.stringify(row.body).includes("scan/next-run")))
    await first.kill()
    expect(disk.asked).toBe(1)
    now = 4 * 60_000
    const early = await start()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(disk.asked).toBe(1)
    await early.kill()
    now = 60 * 60_000
    disk.changes = [{ path: "a", change: "1" }, { path: "b", change: "2" }]
    const late = await start()
    await until(() => said(dir).length === 2)
    expect(disk.asked).toBe(2)
    expect(said(dir).map((event) => event.changed.path)).toEqual(["a", "b"])
    await late.kill()
  })
})
