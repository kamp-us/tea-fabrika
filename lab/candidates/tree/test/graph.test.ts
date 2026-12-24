/**
 * Drawn link graphs against a plain model, with a cut at a drawn storage call.
 *
 * Two to five processes, some of which list `exit`, are linked at random and all watched by one more. Then one of them
 * ends. The model says who ends, with which reason, and who only hears of it.
 */
import { Effect, Layer } from "effect"
import { expect, it } from "vitest"
import * as Life from "../lib/Life.ts"
import * as Tree from "../lib/Tree.ts"
import { faults, Keeper, KeeperLayer, Watcher, WatcherLayer } from "./actors.ts"
import { again, type Cut, Disk, run, settle, world } from "./host.ts"

const layer = Layer.mergeAll(WatcherLayer, KeeperLayer).pipe(Layer.provide(Life.layer), Layer.provideMerge(Life.Directory.layer))
type Move = (tree: Tree.Tree) => Effect.Effect<unknown, unknown>

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const draw = (seed: number) => {
  const next = random(seed)
  const int = (n: number) => Math.floor(next() * n)
  const nodes = Array.from({ length: 2 + int(4) }, () => ({ traps: next() < 0.35 }))
  const links = Array.from({ length: int(9) }, () => [int(nodes.length), int(nodes.length)] as const)
  const victim = int(nodes.length)
  const ends = nodes[victim]!.traps ? (["kill", "stop"] as const) : (["kill", "stop", "boom", "done"] as const)
  return { nodes, links, victim, end: ends[int(ends.length)]!, pick: next }
}

const model = ({ end, links, nodes, victim }: ReturnType<typeof draw>) => {
  const reason = { kill: "killed", stop: "shutdown", boom: "defect", done: "normal" }[end]
  const ended = new Set<number>()
  const hears = nodes.map(() => new Set<string>())
  const queue = [victim]
  // The stop of a parent is asked: a process that lists `exit` hears it first.
  if (end === "stop" && nodes[victim]!.traps) hears[victim]!.add("exit app shutdown")
  while (queue.length > 0) {
    const one = queue.shift()!
    if (ended.has(one)) continue
    ended.add(one)
    for (const [a, b] of links) {
      if (a === b || (a !== one && b !== one)) continue
      const other = a === one ? b : a
      if (ended.has(other)) continue
      if (nodes[other]!.traps) hears[other]!.add(`exit ${one} ${reason}`)
      else if (reason !== "normal") queue.push(other)
    }
  }
  return { ended: [...ended].sort(), reason, hears: hears.map((all) => [...all].sort()) }
}

const play = async (drawn: ReturnType<typeof draw>, cut?: Cut) => {
  const disk = new Disk()
  const send = (node: number, input: string, payload: object, id: string): Move => (tree) =>
    (tree.send as any)(drawn.nodes[node]!.traps ? Keeper : Watcher, `n${node}`, input, payload, { id })
  const poison: Move = (tree) => Effect.andThen(Effect.forkChild(Effect.exit(send(drawn.victim, "boom", {}, "end")(tree))), settle)
  again.add(poison)
  const pid = `n${drawn.victim}#${drawn.victim + 1}.1`
  await run(world({
    disk,
    open: Tree.make({ programs: [Watcher, Keeper] }),
    layer,
    cut,
    moves: [
      ...drawn.nodes.map(({ traps }, i): Move => (tree) =>
        tree.start((traps ? Keeper : Watcher) as typeof Watcher, { name: `n${i}`, id: `n${i}` })),
      (tree) => tree.start(Watcher, { name: "eye", id: "eye" }),
      ...drawn.nodes.map((_, i): Move => (tree) => tree.send(Watcher, "eye", "watch", { name: `n${i}` }, { id: `watch-${i}` })),
      ...drawn.links.map(([a, b], i) => send(a, "tie", { name: `n${b}` }, `tie-${i}`)),
      drawn.end === "kill" ? (tree) => tree.signal(pid, "kill")
        : drawn.end === "stop" ? (tree) => Effect.exit(tree.stop(`n${drawn.victim}`))
        : drawn.end === "boom" ? poison
        : (tree) => Effect.exit(send(drawn.victim, "done", {}, "end")(tree))
    ]
  }))
  const downs: ReadonlyArray<string> = disk.states(`eye#${drawn.nodes.length + 1}`).heard ?? []
  const numbers = (text: string) => text.replace(/n(\d+)#\S+/g, "$1")
  return {
    appends: disk.appends,
    seen: {
      ended: downs.map((down) => Number(/^down n(\d+) /.exec(down)![1])).sort(),
      reasons: [...new Set(downs.map((down) => down.split(" ")[3]!.split(":")[0]))],
      hears: drawn.nodes.map(({ traps }, i) =>
        !traps ? [] : [...(disk.states(`n${i}#${i + 1}`).heard ?? [])].map(numbers).sort())
    }
  }
}

it("who ends, why, and who hears is what the model says, for 120 drawn graphs and 360 cuts", async () => {
  faults.watcher = true
  const kinds = new Set<string>()
  for (let seed = 1; seed <= 120; seed++) {
    const drawn = draw(seed)
    const { ended, hears, reason } = model(drawn)
    const wanted = { ended, reasons: [reason], hears }
    kinds.add(`${drawn.end}/${ended.length > 1}`)
    const calm = await play(drawn)
    expect(calm.seen, `seed ${seed}, no cut`).toEqual(wanted)
    for (let i = 0; i < 3; i++) {
      const cut = { at: 1 + Math.floor(drawn.pick() * calm.appends), after: drawn.pick() < 0.5 }
      expect((await play(drawn, cut)).seen, `seed ${seed}, ${JSON.stringify(cut)}`).toEqual(wanted)
    }
  }
  // Every kind of end was drawn, alone and with a cascade.
  expect([...kinds].sort()).toEqual(["boom/false", "boom/true", "done/false", "kill/false", "kill/true", "stop/false", "stop/true"])
}, 60_000)
