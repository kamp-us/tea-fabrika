/**
 * The lab's own black-box suite (`lab/conformance`), run against the programs as `lab/findings/reading` writes them,
 * on the kernel of this folder. It is that study's adapter with one change: `append` checks the place.
 *
 * Three things the adapter had to settle. Watch has no `poll` input: it runs by itself, so a `poll` moves the test
 * clock by one interval and waits until the run is saved. `settle` reads the journals to see that every connected
 * event was handled. A kill drops every fiber and refuses all later calls; what is in the files stays.
 */
import { Deferred, Effect, Exit, Layer, ManagedRuntime, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { appendFileSync, existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { Driver, Said } from "../../../conformance/driver.ts"
import { conformance } from "../../../conformance/suite.ts"
import { Connection, Journal, Process } from "../kalfa/index.ts"
import { Brief, BriefLayer } from "../programs/Brief.ts"
import { Notes, NotesLayer } from "../programs/Notes.ts"
import { Watch, WatchLayer, Worktree } from "../programs/Watch.ts"

const minute = 60_000
/** The wall clock outlives a kill, so each folder has one. */
const clocks = new Map<string, number>()

const canonical = (event: { readonly _tag: string }): ReadonlyArray<Said> => {
  const { _tag: tag, ...data } = event as any
  switch (tag) {
    case "saved":
    case "archived":
      return [{ tag, data: { id: data.note.id, text: data.note.text } }]
    case "undone":
    case "redone":
    case "nothingToUndo":
    case "nothingToRedo":
      return []
    default:
      return [{ tag, data }]
  }
}

const driver: Driver = {
  name: "reading",
  can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  async start(dir, host) {
    let left = Number.POSITIVE_INFINITY
    let dead = false
    const died = Deferred.makeUnsafe<never, Error>()
    const kill = () => {
      dead = true
      Deferred.doneUnsafe(died, Exit.fail(new Error("killed")))
    }
    const file = (process: string) => join(dir, `${process}.jsonl`)
    const lines = (process: string): ReadonlyArray<string> =>
      existsSync(file(process)) ? readFileSync(file(process), "utf8").split("\n").filter((line) => line !== "") : []
    const JournalFiles = Layer.succeed(Journal.Journal, {
      read: (process) => Effect.sync(() => lines(process)),
      append: (process, at, line) =>
        Effect.suspend(() => {
          if (lines(process).length !== at) return Effect.fail(new Journal.TakenOver({ process }))
          if (!dead && --left === 0) kill()
          if (dead) return Effect.die(new Error("killed")) // not `never`: an append cannot be interrupted
          return Effect.sync(() => appendFileSync(file(process), `${line}\n`))
        })
    })
    const Host = Layer.succeed(Worktree, { changes: (folder) => Effect.promise(() => host.changes(folder)) })
    const runtime = ManagedRuntime.make(
      Layer.mergeAll(NotesLayer, WatchLayer, BriefLayer).pipe(
        Layer.provide(Host),
        Layer.provideMerge(JournalFiles),
        Layer.provideMerge(TestClock.layer())
      )
    )
    const scope = Effect.runSync(Scope.make())
    const world = await runtime.runPromise(
      Effect.gen(function*() {
        yield* TestClock.setTime(clocks.get(dir) ?? 0)
        const notesA = yield* Process.make(Notes, { id: "notes-a" })
        const notesB = yield* Process.make(Notes, { id: "notes-b" })
        const watch = yield* Process.make(Watch, { id: "watch", args: { folder: "repo" } })
        const brief = yield* Process.make(Brief, { id: "brief" })
        yield* Connection.make({ from: notesA, event: "found", to: brief, input: "heard" })
        yield* Connection.make({ from: watch, event: "changed", to: brief, input: "changed" })
        return { "notes-a": notesA, "notes-b": notesB, watch, brief } as Record<string, Process.Process<any>>
      }).pipe(Scope.provide(scope))
    )
    const alive = <A, E>(effect: Effect.Effect<A, E>) =>
      dead ? Promise.reject(new Error("killed")) : runtime.runPromise(Effect.raceFirst(effect, Deferred.await(died)) as Effect.Effect<A, any>)
    const until = (ready: () => boolean) =>
      Effect.gen(function*() {
        while (!ready()) yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)))
      })
    const nextRun = () =>
      lines("watch").flatMap((line) => JSON.parse(line).changes).findLast((change) => change.state === "scan/next-run")?.after ?? -1
    await alive(until(() => nextRun() > (clocks.get(dir) ?? 0)))

    return {
      killAtStorageCall: (n) => void (left = n),
      send: (process, input) => {
        if (input.tag !== "poll") {
          return alive(Effect.asVoid(world[process]!.send(input.tag, input.data as never, { id: input.id })))
        }
        const now = (clocks.get(dir) ?? 0) + 5 * minute
        clocks.set(dir, now)
        return alive(Effect.andThen(TestClock.setTime(now), until(() => nextRun() > now)))
      },
      settle: () => {
        const waiting = (from: string, tag: string) => {
          const done = new Set(lines("brief").map((line) => JSON.parse(line).id))
          return lines(from).flatMap((line) => JSON.parse(line).events)
            .some((event, index) => event.tag === tag && !done.has(`${from}/${index}`))
        }
        return alive(until(() => !waiting("notes-a", "found") && !waiting("watch", "changed")))
      },
      said: (process) => {
        const total = lines(process).flatMap((line) => JSON.parse(line).events).length
        return alive(Effect.map(Stream.runCollect(Stream.take(world[process]!.events, total)), (events) => [...events].flatMap(canonical)))
      },
      kill: async () => {
        kill()
        await Effect.runPromise(Scope.close(scope, Exit.void).pipe(Effect.timeout("200 millis"), Effect.ignore))
        void runtime.dispose()
      }
    }
  }
}

export { driver }
conformance(driver, { seeds: 25 })
