/**
 * The construction form as the shared suite drives it. This is the ledger candidate's adapter with its imports changed.
 *
 * Watch has no `poll` input: it runs by itself. So a `poll` moves the test clock by one interval and waits until the
 * time of the next run is saved, as the reading study's own adapter does.
 */
import { join } from "node:path"

import { EntryId, Ledger, Revision } from "@kalfa/ledger"
import { Effect, Exit, Layer, ManagedRuntime, Option, Scope } from "effect"
import { TestClock } from "effect/testing"

import type { Driver, Said } from "../../../conformance/driver.ts"
import { Connection, Process } from "../kalfa/index.ts"
import { Brief, BriefLayer } from "../programs/Brief.ts"
import { Notes, NotesLayer } from "../programs/Notes.ts"
import { Watch, WatchLayer, Worktree } from "../programs/Watch.ts"
import * as Disk from "../../../candidates/ledger/test/disk.ts"

const minute = 60_000
/** The wall clock outlives a kill, so each folder has one. */
const clocks = new Map<string, number>()

const canonical = ({ event, tag }: { readonly tag: string; readonly event: any }): ReadonlyArray<Said> => {
  switch (tag) {
    case "saved":
    case "archived":
      return [{ tag, data: { id: event.note.id, text: event.note.text } }]
    case "undone":
    case "redone":
    case "nothingToUndo":
    case "nothingToRedo":
      return []
    default:
      return [{ tag, data: event }]
  }
}

export const driver = (grain: Disk.Grain = "commit"): Driver => ({
  name: `construction-${grain}`,
  can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  async start(dir, host) {
    const disk = Disk.open(join(dir, "ledger.db"), { grain })
    const runtime = ManagedRuntime.make(
      Layer.mergeAll(NotesLayer, WatchLayer, BriefLayer).pipe(
        Layer.provide(Layer.succeed(Worktree, { changes: (folder) => Effect.promise(() => host.changes(folder)) })),
        Layer.provideMerge(disk.layer),
        Layer.provideMerge(TestClock.layer())
      )
    )
    const scope = Effect.runSync(Scope.make())
    const dead = disk.died.then(() => Promise.reject(new Error("this copy was killed")))
    dead.catch(() => undefined)
    const alive = <A, E>(effect: Effect.Effect<A, E, Ledger>): Promise<A> => {
      if (disk.dead()) return Promise.reject(new Error("this copy was killed"))
      const work = runtime.runPromise(effect)
      work.catch(() => undefined)
      return Promise.race([work, dead])
    }
    const world = await runtime.runPromise(
      Effect.gen(function*() {
        yield* TestClock.setTime(clocks.get(dir) ?? 0)
        const notesA = yield* Process.make(Notes, { id: "notes-a" })
        const notesB = yield* Process.make(Notes, { id: "notes-b" })
        const watch = yield* Process.make(Watch, { id: "watch", args: { folder: "repo" } })
        const brief = yield* Process.make(Brief, { id: "brief" })
        yield* Connection.make({ from: notesA, event: "found", to: brief, input: "heard" })
        yield* Connection.make({ from: watch, event: "changed", to: brief, input: "changed" })
        return { "notes-a": notesA, "notes-b": notesB, watch, brief }
      }).pipe(Scope.provide(scope))
    )
    const until = (ready: Effect.Effect<boolean, unknown, Ledger>) =>
      Effect.gen(function*() {
        while (!(yield* ready)) yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)))
      })
    /** Every step entry of a process, reading only the new ones each time. */
    const held = new Map<string, Array<{ revision: number; body: any }>>()
    const recordsOf = (process: string) =>
      Effect.flatMap(Ledger, (ledger) =>
        ledger.transaction((tx) => {
          const found = held.get(process) ?? []
          held.set(process, found)
          for (let after = Option.some(Revision.make(found.at(-1)?.revision ?? 0)); Option.isSome(after);) {
            const page = tx.read(`steps/${process}`, after.value)
            found.push(...page.entries)
            after = page.next
          }
          return found
        }))
    const done = new Set<string>()
    /** The time `Every` saved for its next round, from the file: a second declaration of its state would be refused. */
    const nextRun = Effect.map(recordsOf("watch"), (records): number =>
      records.flatMap(({ body }) => body.changes ?? []).findLast((change) => change.state === "scan/next-run")?.patch.set ?? -1)
    await alive(until(Effect.map(nextRun, (at) => at > (clocks.get(dir) ?? 0))))
    /** Every event of the kind that was carried and handled. */
    const heard = (from: "notes-a" | "watch", tag: string, input: string) =>
      Effect.gen(function*() {
        const ledger = yield* Ledger
        for (const { body, revision } of yield* recordsOf(from)) {
          for (const [index, said] of ((body.events ?? []) as ReadonlyArray<any>).entries()) {
            if (said.tag !== tag) continue
            const id = EntryId.make(`event:${from}.${revision}.${index}:${input}`)
            if (done.has(id)) continue
            const at = yield* ledger.transaction((tx) => Option.getOrUndefined(tx.get("inbox/brief", id))?.revision)
            if (at === undefined || (yield* world.brief.store.outcomeOf(at)) === undefined) return false
            done.add(id)
          }
        }
        return true
      })
    return {
      killAtStorageCall: disk.killAt,
      send: (process, input) => {
        if (input.tag !== "poll") {
          return alive(Effect.asVoid((world as any)[process].send(input.tag, input.data, { id: input.id }) as Effect.Effect<void>))
        }
        const now = (clocks.get(dir) ?? 0) + 5 * minute
        clocks.set(dir, now)
        return alive(Effect.andThen(TestClock.setTime(now), until(Effect.map(nextRun, (at) => at > now))))
      },
      settle: () => alive(until(Effect.map(Effect.all([heard("notes-a", "found", "heard"), heard("watch", "changed", "changed")]), ([a, b]) => a && b))),
      said: (process) => alive(Effect.map(recordsOf(process), (records) => records.flatMap(({ body }) => (body.events ?? []).flatMap(canonical)))),
      kill: async () => {
        disk.kill()
        await Effect.runPromise(Scope.close(scope, Exit.void).pipe(Effect.timeout("200 millis"), Effect.ignore))
        void runtime.dispose().catch(() => undefined)
      }
    }
  }
})
