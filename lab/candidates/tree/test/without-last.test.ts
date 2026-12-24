/**
 * How far a library gets with no `Step.last` in the kernel: the end is a request like any other, kept with the step, and
 * the table carries it out. Everything holds but one thing: work beside the handlers can still keep a step after it.
 */
import { Effect, Layer, Option, Schema } from "effect"
import { expect, it } from "vitest"
import { Program, State, Step } from "../kalfa/index.ts"
import * as Life from "../lib/Life.ts"
import * as Tree from "../lib/Tree.ts"
import { cuts, Disk, run, settle, world } from "./host.ts"

const n = State.make("n", { schema: Schema.Int, defaultValue: () => 0 })
const beside = State.make("beside", { schema: Schema.Int, defaultValue: () => 0 })
const Plain = Program.make("plain", { inputs: { add: {}, done: {} } }).pipe(Life.acting)
const layerWith = (busy: boolean) =>
  Plain.toLayer(Effect.gen(function*() {
    if (busy) {
      yield* Step.run(State.update(beside, (n) => n + 1)).pipe(
        Effect.andThen(Effect.yieldNow), Effect.repeat({ times: 5_000 }), Effect.forkScoped)
    }
    return Plain.of({
      add: () => State.update(n, (n) => n + 1),
      done: () => Life.ask({ _tag: "end", reason: { _tag: "normal" } })
    })
  })).pipe(Layer.provide(Life.layer), Layer.provideMerge(Life.Directory.layer))

type Move = (tree: Tree.Tree) => Effect.Effect<unknown, unknown>
const moves: ReadonlyArray<Move> = [
  (tree) => tree.start(Plain, { name: "p", id: "p" }),
  // Three messages in the box at once: the one after the end must not be handled.
  (tree) => Effect.all([
    tree.send(Plain, "p", "add", {}, { id: "1" }),
    Effect.exit(tree.send(Plain, "p", "done", {}, { id: "2" })),
    Effect.exit(tree.send(Plain, "p", "add", {}, { id: "3" }))
  ], { concurrency: "unbounded" }).pipe(Effect.exit),
  (tree) => Effect.map(tree.whereis("p"), (found) => expect(Option.isNone(found)).toBe(true))
]
const open = Tree.make({ programs: [Plain] })

it("holds at every cut: no message is handled after the end, the end is told once, and nobody runs it again", async () => {
  const calm = new Disk()
  await run(world({ disk: calm, open, layer: layerWith(false), moves }))
  for (const cut of [undefined, ...cuts(calm.appends)]) {
    const disk = new Disk()
    await run(world({ disk, open, layer: layerWith(false), moves, cut }))
    const ends = disk.lines("table").flatMap(({ events }) => events).filter(({ tag }) => tag === "ended")
    expect([disk.states("p#1").n, ends.map(({ event }) => event.reason._tag)], JSON.stringify(cut)).toEqual([1, ["normal"]])
  }
})

it("BREAKS: work beside the handlers keeps steps after the step that asked for the end", () =>
  run(Effect.gen(function*() {
    const disk = new Disk()
    yield* world({ disk, open, layer: layerWith(true), moves })
    const lines = disk.lines("p#1")
    const asked = lines.findIndex(({ events }) => events.some(({ tag }: any) => tag === "asked"))
    expect(asked).toBeGreaterThan(0)
    expect(lines.length - 1 - asked).toBeGreaterThan(0)
    yield* settle
  })))
