/** Drawn runs of starts, stops, monitors and demonitors against a plain model of the table, with a cut at a drawn call. */
import { Effect, Layer, Option } from "effect"
import { expect, it } from "vitest"
import * as Life from "../lib/Life.ts"
import * as Tree from "../lib/Tree.ts"
import { Watcher, WatcherLayer, Worker, WorkerLayer } from "./actors.ts"
import { type Cut, Disk, run, world } from "./host.ts"

const layer = Layer.mergeAll(WatcherLayer, WorkerLayer).pipe(Layer.provide(Life.layer), Layer.provideMerge(Life.Directory.layer))
type Move = (tree: Tree.Tree) => Effect.Effect<unknown, unknown>
type Op = { readonly do: "hire" | "dismiss" | "stop" | "watch" | "unwatch"; readonly by: "p" | "q"; readonly name: string; readonly n: number }

const draw = (seed: number): { ops: ReadonlyArray<Op>; next: () => number } => {
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  for (let i = 0; i < 5; i++) next()
  const kinds = ["hire", "hire", "dismiss", "stop", "watch", "watch", "unwatch"] as const
  return {
    next,
    ops: Array.from({ length: 4 + Math.floor(next() * 14) }, () => ({
      do: kinds[Math.floor(next() * kinds.length)]!,
      by: next() < 0.5 ? "p" as const : "q" as const,
      name: "abc"[Math.floor(next() * 3)]!,
      n: 1 + Math.floor(next() * 3)
    }))
  }
}

const model = (ops: ReadonlyArray<Op>) => {
  let serial = 3
  const live = new Map<string, { pid: string; parent: string }>()
  const refs = { p: 0, q: 0 }
  const heard: Record<"p" | "q", Array<string>> = { p: [], q: [] }
  const monitors: Array<{ by: "p" | "q"; ref: number; pid: string; name: string }> = []
  const end = (name: string) => {
    const pid = live.get(name)!.pid
    live.delete(name)
    for (let i = 0; i < monitors.length;) {
      if (monitors[i]!.pid !== pid) i++
      else heard[monitors.splice(i, 1)[0]!.by].push(`down ${name} ${pid} shutdown`)
    }
  }
  for (const { by, do: kind, n, name } of ops) {
    const found = live.get(name)
    if (kind === "hire") {
      const pid = `${name}#${serial++}.1`
      if (found === undefined) live.set(name, { pid, parent: by })
    } else if (kind === "stop" && found !== undefined) end(name)
    else if (kind === "dismiss" && found?.parent === by) end(name)
    else if (kind === "watch") {
      refs[by]++
      if (found === undefined) heard[by].push(`down ${name} - noproc`)
      else monitors.push({ by, ref: refs[by], pid: found.pid, name })
    } else if (kind === "unwatch") {
      const at = monitors.findIndex((monitor) => monitor.by === by && monitor.ref === n)
      if (at >= 0) monitors.splice(at, 1)
    }
  }
  return { live: Object.fromEntries([...live].map(([name, { pid }]) => [name, pid]).sort()), heard }
}

const play = async (ops: ReadonlyArray<Op>, cut?: Cut) => {
  const disk = new Disk()
  let live: Record<string, string> = {}
  const send = (by: "p" | "q", input: string, payload: object, id: string): Move => (tree) =>
    (tree.send as any)(Watcher, by, input, payload, { id })
  await run(world({
    disk,
    cut,
    layer,
    open: Tree.make({ programs: [Watcher, Worker] }),
    moves: [
      ...(["p", "q"] as const).map((name): Move => (tree) => tree.start(Watcher, { name, id: name })),
      ...ops.map(({ by, do: kind, n, name }, i): Move =>
        kind === "hire" ? send(by, "hire", { name, link: false }, `${i}`)
          : kind === "dismiss" ? send(by, "dismiss", { name }, `${i}`)
          : kind === "watch" ? send(by, "watch", { name }, `${i}`)
          : kind === "unwatch" ? send(by, "unwatch", { ref: `${by === "p" ? "p#1" : "q#2"}/${n}` }, `${i}`)
          : (tree) => Effect.exit(tree.stop(name))),
      (tree) => Effect.map(
        Effect.forEach(["a", "b", "c"], (name) => tree.whereis(name)),
        (found) => void (live = Object.fromEntries(found.flatMap(Option.toArray).map(({ name, pid }) => [name, pid])))
      )
    ]
  }))
  return { appends: disk.appends, seen: { live, heard: { p: disk.states("p#1").heard ?? [], q: disk.states("q#2").heard ?? [] } } }
}

it("names, lives, parents and monitors follow the model, for 100 drawn runs and 200 cuts", async () => {
  let downs = 0
  for (let seed = 1; seed <= 100; seed++) {
    const { next, ops } = draw(seed)
    const wanted = model(ops)
    downs += wanted.heard.p.length + wanted.heard.q.length
    const calm = await play(ops)
    expect(calm.seen, `seed ${seed}`).toEqual(wanted)
    for (let i = 0; i < 2; i++) {
      const cut = { at: 1 + Math.floor(next() * calm.appends), after: next() < 0.5 }
      expect((await play(ops, cut)).seen, `seed ${seed} ${JSON.stringify(cut)}`).toEqual(wanted)
    }
  }
  expect(downs).toBeGreaterThan(100)
}, 60_000)
