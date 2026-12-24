/** The program in `programs/Desk.ts`: Notes and Watch as they are, under a supervisor, with a host that has a bug. */
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import * as Life from "../lib/Life.ts"
import * as Tree from "../lib/Tree.ts"
import { Desk, DeskLayer, Log, LogLayer } from "../programs/Desk.ts"
import { Notes, NotesLayer } from "../programs/Notes.ts"
import { Watch, WatchLayer, Worktree } from "../programs/Watch.ts"
import { again, type Cut, cuts, Disk, run, settle, world } from "./host.ts"

type Move = (tree: Tree.Tree) => Effect.Effect<unknown, unknown>

const play = async (cut?: Cut) => {
  let broken = false
  const host = Layer.succeed(Worktree, {
    changes: () => Effect.suspend(() => broken ? Effect.die(new RangeError("bad index")) : Effect.succeed([{ path: "a.ts", change: "1" }]))
  })
  const layer = Layer.mergeAll(NotesLayer, WatchLayer, DeskLayer, LogLayer).pipe(
    Layer.provide(host),
    Layer.provideMerge(Life.Directory.layer)
  )
  const scan: Move = (tree) =>
    Effect.andThen(Effect.forkChild(Effect.exit(tree.send(Watch, "watch", "scan", {}, { id: "scan" }))), settle)
  again.add(scan)
  const disk = new Disk()
  await run(world({
    disk,
    cut,
    layer,
    open: Tree.make({ programs: [Notes, Watch, Desk, Log] }),
    moves: [
      (tree) => tree.start(Desk, { name: "desk", id: "desk" }),
      (tree) => tree.start(Log, { name: "log", id: "log" }),
      (tree) => tree.send(Notes, "notes", "save", { text: "Buy oat milk" }, { id: "save" }),
      (tree) => tree.send(Log, "log", "follow", { name: "watch" }, { id: "follow" }),
      () => Effect.sync(() => void (broken = true)),
      scan,
      () => Effect.sync(() => void (broken = false)),
      () => TestClock.adjust("1 second"),
      (tree) => tree.send(Watch, "watch", "scan", {}, { id: "scan" })
    ]
  }))
  const said = (key: string, tag: string) =>
    disk.lines(key).flatMap(({ events }) => events).filter((event) => event.tag === tag).map(({ event }) => event)
  return {
    appends: disk.appends,
    seen: {
      notes: said("notes#2", "saved").map(({ note }) => [note.id, note.text]),
      scans: said("watch#3", "scanned").length,
      restarts: said("desk#1", "restarting").map(({ name, reason, wait }) => [name, reason.class, wait])
    }
  }
}

it("Watch dies on a bug of its host and comes back, Notes goes on, and the log says so once, at every cut", async () => {
  const calm = await play()
  expect(calm.seen).toEqual({
    notes: [[1, "Buy oat milk"], [2, "watch ended: defect"]],
    scans: 1,
    restarts: [["watch", "RangeError", 1000]]
  })
  const wrong: Array<unknown> = []
  for (const cut of cuts(calm.appends)) {
    const { seen } = await play(cut)
    if (JSON.stringify(seen) !== JSON.stringify(calm.seen)) wrong.push([cut, seen])
  }
  expect(wrong).toEqual([])
})
