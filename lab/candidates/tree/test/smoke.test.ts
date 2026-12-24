import { Effect, Layer, Schedule } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import * as Life from "../lib/Life.ts"
import * as Supervisor from "../lib/Supervisor.ts"
import * as Tree from "../lib/Tree.ts"
import { Boss, faults, Watcher, WatcherLayer, Worker, WorkerLayer } from "./actors.ts"
import { Disk, makeHost, run, settle } from "./host.ts"

it("a supervised worker dies, comes back and goes on with the message", () =>
  run(Effect.gen(function*() {
    faults.boom = 2
    const disk = new Disk()
    const layer = Layer.mergeAll(
      WorkerLayer, WatcherLayer,
      Supervisor.layer(Boss, {
        children: [Supervisor.child(Worker, { name: "w" })],
        restart: Schedule.exponential("1 second").pipe(Schedule.upTo({ times: 3 }))
      })
    ).pipe(Layer.provide(Life.layer), Layer.provideMerge(Life.Directory.layer), Layer.provideMerge(makeHost(disk).journal))
    yield* Effect.gen(function*() {
      const tree = yield* Tree.make({ programs: [Worker, Watcher, Boss] })
      expect(yield* tree.start(Boss, { name: "boss" })).toEqual({ _tag: "started", pid: "boss#1.1" })
      yield* settle
      expect(yield* tree.send(Worker, "w", "add", { n: 2 })).toEqual([{ _tag: "added", total: 2 }])
      yield* Effect.forkChild(tree.send(Worker, "w", "boom", {}))
      yield* settle
      yield* TestClock.adjust("1 second")
      yield* settle
      yield* TestClock.adjust("2 seconds")
      yield* settle
      expect(yield* tree.send(Worker, "w", "add", { n: 2 })).toEqual([{ _tag: "added", total: 1004 }])
      expect((yield* tree.ps).map((e) => [e.key, e.life, e.status])).toEqual([["boss#1", 1, "live"], ["w#2", 3, "live"]])
    }).pipe(Effect.scoped, Effect.provide(layer))
  })))
