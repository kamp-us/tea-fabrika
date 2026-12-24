/**
 * The host is cut at every storage call, before the line lands and after it, and the world goes on with a new host.
 * What everybody heard, and what every process holds, must be what it is with no cut.
 */
import { Effect, Layer, Option, Schedule } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import * as Flow from "../lib/Flow.ts"
import * as Life from "../lib/Life.ts"
import * as Supervisor from "../lib/Supervisor.ts"
import * as Tree from "../lib/Tree.ts"
import { Boss, Crash, CrashLayer, faults, Keeper, KeeperLayer, Ticker, TickerLayer, Watcher, WatcherLayer, Worker, WorkerLayer } from "./actors.ts"
import { again, type Cut, cuts, Disk, run, settle, world } from "./host.ts"

const Good = Flow.make("good")
const Bad = Flow.make("bad")
const Taken = Flow.make("taken")
const programs = [Worker, Watcher, Keeper, Ticker, Boss, Crash, Good, Bad, Taken] as const
const layer = Layer.mergeAll(
  WorkerLayer, WatcherLayer, KeeperLayer, TickerLayer, CrashLayer,
  Flow.layer(Good, [Supervisor.child(Worker, { name: "a" }), Supervisor.child(Worker, { name: "b" })]),
  Flow.layer(Bad, [Supervisor.child(Worker, { name: "a" }), Supervisor.child(Worker, { name: "b" }), Supervisor.child(Crash, { name: "c" })]),
  Flow.layer(Taken, [Supervisor.child(Worker, { name: "a" }), Supervisor.child(Worker, { name: "d" })]),
  Supervisor.layer(Boss, {
    children: [Supervisor.child(Worker, { name: "a" }), Supervisor.child(Worker, { name: "b" })],
    restart: Schedule.max([Schedule.spaced("10 seconds"), Schedule.recurs(2)])
  })
).pipe(Layer.provide(Life.layer), Layer.provideMerge(Life.Directory.layer))

type Move = (tree: Tree.Tree) => Effect.Effect<unknown, unknown>
const send = (program: any, name: string, input: string, payload: object, id: string): Move => (tree) =>
  (tree.send as any)(program, name, input, payload, { id })
/** Sends without waiting: the message may kill its receiver again and again. */
const post = (program: any, name: string, input: string, payload: object, id: string): Move => {
  const move: Move = (tree) =>
    Effect.andThen(Effect.forkChild(Effect.exit((tree.send as any)(program, name, input, payload, { id }) as Effect.Effect<unknown>)), settle)
  again.add(move)
  return move
}
const pass = (time: string): Move => () => TestClock.adjust(time as "1 second")

const play = async (moves: ReadonlyArray<Move>, fault: number, cut?: Cut) => {
  faults.boom = fault
  const disk = new Disk()
  await run(world({ disk, open: Tree.make({ programs }), layer, moves, cut }))
  return disk
}

/** What the outside can see: what each process holds and said, who is on record, and each end. */
const seen = (disk: Disk) => {
  const processes = [...disk.files.keys()].filter((key) => key !== "table").sort()
  const table = disk.states("table")
  return {
    heard: Object.fromEntries(processes.map((key) => [key, disk.states(key).heard ?? []])),
    total: Object.fromEntries(processes.map((key) => [key, disk.states(key).total ?? 0])),
    said: Object.fromEntries(processes.map((key) => [key,
      disk.lines(key).flatMap(({ events }) => events).filter(({ tag }) => tag !== "asked" && tag !== "ticked")])),
    record: Object.entries(table).filter(([key, value]) => key.startsWith("entry/") && value !== undefined)
      .map(([, { key, life, parent, status }]: any) => [key, life, parent, status]),
    ends: disk.lines("table").flatMap(({ events }) => events).filter(({ tag }) => tag === "ended")
      .map(({ event }) => [event.key, event.reason])
  }
}

const everywhere = async (moves: ReadonlyArray<Move>, fault: number, check: (disk: Disk) => void) => {
  const calm = await play(moves, fault)
  check(calm)
  const wrong: Array<unknown> = []
  const points = cuts(calm.appends)
  for (const cut of points) {
    const disk = await play(moves, fault, cut).catch((error) => String(error))
    try {
      if (typeof disk === "string") throw new Error(disk)
      expect(seen(disk)).toEqual(seen(calm))
      check(disk)
    } catch (error) {
      wrong.push({ cut, error: String(error).slice(0, 700) })
    }
  }
  expect(wrong.slice(0, 3), `${wrong.length} of ${points.length} cuts differ`).toEqual([])
  return points.length
}

const forever = Number.POSITIVE_INFINITY
const start = (program: any, name: string): Move => (tree) => tree.start(program, { name, id: `start-${name}` } as never)

describe("a cut at every storage call changes nothing that anybody sees", () => {
  it("monitor: one down message, with the pid and the class, after everything that life sent", () =>
    everywhere([
      start(Watcher, "eye"),
      send(Watcher, "eye", "hire", { name: "w", link: false }, "1"),
      send(Watcher, "eye", "watch", { name: "w" }, "2"),
      send(Watcher, "eye", "watch", { name: "nobody" }, "3"),
      send(Worker, "w", "say", { to: "eye", words: ["one", "two", "three"] }, "4"),
      post(Worker, "w", "boom", {}, "5")
    ], forever, (disk) =>
      expect(disk.states("eye#1").heard).toEqual(["down nobody - noproc", "one", "two", "three", "down w w#2.1 defect:Bug"])))

  it("start, monitor and send in one step: the child gets its work and its end is heard", () =>
    everywhere([
      start(Watcher, "eye"),
      send(Watcher, "eye", "errand", { name: "w" }, "1"),
      send(Watcher, "eye", "errand", { name: "w" }, "2")
    ], 0, (disk) => {
      expect(disk.states("eye#1").heard).toEqual(["down w w#2.1 normal", "down w w#3.1 normal"])
      expect([disk.states("w#2").total, disk.states("w#3").total]).toEqual([7, 7])
    }))

  it("link: a defect ends the linked life with the same reason, and one that lists `exit` hears of it and lives", () =>
    everywhere([
      start(Watcher, "eye"),
      start(Keeper, "keeper"),
      send(Watcher, "eye", "hire", { name: "w", link: true }, "1"),
      send(Keeper, "keeper", "tie", { name: "eye" }, "2"),
      post(Worker, "w", "boom", {}, "3")
    ], forever, (disk) => {
      expect(disk.states("keeper#2").heard).toEqual(["exit eye#1.1 defect"])
      expect(seen(disk).ends).toEqual([["w#3", { _tag: "defect", class: "Bug" }], ["eye#1", { _tag: "defect", class: "Bug" }]])
    }))

  it("supervisor: a restart keeps the state, runs the message again first, and a life that worked resets the count", () =>
    everywhere([
      start(Boss, "boss"),
      send(Worker, "a", "add", { n: 1 }, "1"),
      post(Worker, "a", "boom", {}, "2"),
      post(Worker, "a", "add", { n: 1 }, "3"),
      pass("9 seconds"), pass("1 second"), pass("10 seconds"),
      send(Worker, "a", "add", { n: 1 }, "4")
    ], 2, (disk) => {
      expect(disk.states("a#2").total).toBe(1003)
      expect(seen(disk).record).toEqual([["boss#1", 1, "app", "live"], ["a#2", 3, "boss#1", "live"], ["b#3", 1, "boss#1", "live"]])
    }))

  it("supervisor: the schedule ends after the same number of restarts, wherever the host was cut", () =>
    everywhere([
      start(Boss, "boss"),
      post(Worker, "a", "boom", {}, "1"),
      pass("10 seconds"), pass("10 seconds"), pass("10 seconds"), pass("1 day")
    ], forever, (disk) => {
      expect(disk.states("a#2").total).toBeUndefined()
      expect(seen(disk).said["boss#1"]!.map(({ event, tag }: any) => [tag, event.restarts]))
        .toEqual([["restarting", 1], ["restarting", 2], ["gaveUp", 2]])
      expect(seen(disk).record).toEqual([["boss#1", 1, "app", "live"], ["a#2", 3, "boss#1", "down"], ["b#3", 1, "boss#1", "live"]])
    }))

  it("the end of a supervisor stops its children, last first, and frees their names", () =>
    everywhere([
      start(Boss, "boss"),
      send(Worker, "a", "add", { n: 1 }, "1"),
      (tree) => Effect.catch(tree.stop("boss"), () => Effect.void),
      start(Worker, "a"),
      send(Worker, "a", "add", { n: 5 }, "2")
    ], 0, (disk) => {
      expect(seen(disk).ends.map(([key]) => key)).toEqual(["boss#1", "b#3", "a#2"])
      expect(disk.states("a#4").total).toBe(5)
    }))

  it("flow: children start in order, each when the one before is ready", () =>
    everywhere([start(Good, "good")], 0, (disk) => {
      const table = disk.lines("table").flatMap(({ events }) => events)
        .filter(({ event, tag }) => (tag === "accepted" || tag === "ready") && event.key !== "good#1").map(({ event, tag }) => `${tag} ${event.key}`)
      expect(table).toEqual(["accepted a#2", "ready a#2", "accepted b#3", "ready b#3"])
      expect(seen(disk).said["good#1"]).toEqual([{ tag: "started", event: {} }])
    }))

  it("flow: when one cannot start, the ones before it end, last first, and a borrowed name is left alone", () =>
    everywhere([
      start(Worker, "d"),
      (tree) => Effect.exit(tree.start(Bad, { name: "bad", id: "bad" })),
      (tree) => Effect.exit(tree.start(Taken, { name: "taken", id: "taken" }))
    ], 0, (disk) => {
      expect(seen(disk).ends.map(([key]) => key)).toEqual(["bad#2", "c#5", "b#4", "a#3", "taken#6", "a#7"])
      expect(seen(disk).record).toEqual([["d#1", 1, "app", "live"]])
    }))

  it("finish: the last step is the last line, with work of its own beside the handlers", () =>
    everywhere([
      start(Ticker, "t"),
      pass("3 seconds"),
      (tree) => Effect.exit(tree.send(Ticker, "t", "done", {}, { id: "1" })),
      pass("5 seconds"),
      (tree) => Effect.map(tree.whereis("t"), (found) => expect(Option.isNone(found)).toBe(true))
    ], 0, (disk) => {
      expect(disk.lines("t#1").findIndex(({ last }) => last)).toBe(disk.lines("t#1").length - 1)
    }))
})
