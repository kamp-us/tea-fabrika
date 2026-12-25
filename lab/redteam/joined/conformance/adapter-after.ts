// The author's own adapter, word for word, on a disk that cuts after a call. The adapter is not an independent one.
/**
 * The joined kernel as the shared suite drives it. Two choices differ from the suite and are settled here:
 *
 * - Watch has no `poll` input: it looks by itself. So a `poll` moves the test clock to the next look and waits until its answer is
 *   taken. Then the clock moves on by a millisecond, as a real one does, so that a restart is not at the very time of a look.
 * - `scan` is outside work: its answer is a later step. The suite's `settle` waits for it.
 */
import { join } from "node:path"

import { Ledger, Revision } from "@kalfa/ledger"
import { Effect, Exit, Layer, ManagedRuntime, Option, Scope } from "effect"
import { TestClock } from "effect/testing"

import type { Driver, Said } from "../../../conformance/driver.ts"
import { Connection, Process } from "../../../candidates/joined/kalfa/index.ts"
import { Brief, BriefLayer } from "../../../candidates/joined/programs/Brief.ts"
import { Notes, NotesLayer } from "../../../candidates/joined/programs/Notes.ts"
import { Watch, WatchLayer, Worktree } from "../../../candidates/joined/programs/Watch.ts"
import * as Disk from "./disk-after.ts"

const minute = 60_000
/** The wall clock outlives a kill, so each folder has one. */
const clocks = new Map<string, number>()
const left = new Set(["undone", "redone", "nothingToUndo", "nothingToRedo", "failed"])

const canonical = ({ event, tag }: { readonly tag: string; readonly event: any }): ReadonlyArray<Said> => {
  if (tag === "saved" || tag === "archived") return [{ tag, data: { id: event.note.id, text: event.note.text } }]
  return left.has(tag) ? [] : [{ tag, data: event }]
}

/** The clock jumps five minutes at a `poll`, and a recheck each second would be made 300 times in each stream. One copy needs none. */
const patient = { recheck: "1 day" } as const

export const driver = (grain: Disk.Grain = "commit", more: Partial<Process.Settings> = {}, settings: Partial<Process.Settings> = { ...patient, ...more }): Driver => ({
  name: `joined-${grain}`,
  can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  async start(dir, host) {
    const disk = Disk.open(join(dir, "ledger.db"), { grain })
    let looks = 0
    let answer = ""
    const changes = () =>
      Effect.promise(async () => {
        const found = await host.changes("repo")
        looks += 1
        answer = JSON.stringify(found)
        return found
      })
    const runtime = ManagedRuntime.make(
      Layer.mergeAll(NotesLayer, WatchLayer, BriefLayer).pipe(
        Layer.provide(Layer.succeed(Worktree, { changes })),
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
        const notesA = yield* Process.make(Notes, { id: "notes-a", settings })
        const notesB = yield* Process.make(Notes, { id: "notes-b", settings })
        const watch = yield* Process.make(Watch, { id: "watch", args: { folder: "repo" }, settings })
        const brief = yield* Process.make(Brief, { id: "brief", settings })
        yield* Connection.make("full-list", { from: notesA, event: "found", to: brief, input: "heard" })
        yield* Connection.make("changes", { from: watch, event: "changed", to: brief, input: "changed" })
        return { "notes-a": notesA, "notes-b": notesB, watch, brief }
      }).pipe(Scope.provide(scope))
    )
    const until = (ready: Effect.Effect<boolean, unknown, Ledger>) =>
      Effect.gen(function*() {
        const end = Date.now() + 3_000
        while (!(yield* ready)) {
          if (Date.now() > end) return yield* Effect.die(new Error("the world did not settle in 3 seconds"))
          yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 1)))
        }
      })
    /** Every entry of a stream, reading only the new ones each time. */
    const held = new Map<string, Array<{ revision: number; id: string; type: string; body: any }>>()
    const entriesOf = (stream: string) =>
      Effect.flatMap(Ledger, (ledger) =>
        ledger.transaction((tx) => {
          const found = held.get(stream) ?? []
          held.set(stream, found)
          for (let after = Option.some(Revision.make(found.at(-1)?.revision ?? 0)); Option.isSome(after);) {
            const page = tx.read(stream, after.value)
            found.push(...page.entries)
            after = page.next
          }
          return found
        }))
    /** Everything that came in is handled, and nothing outside is asked but the look that waits for its time. */
    const quiet = (process: "watch" | "brief") =>
      Effect.gen(function*() {
        const [came, done, asked] = [yield* entriesOf(`inbox/${process}`), yield* entriesOf(`steps/${process}`), yield* world[process].requests]
        return (done.at(-1)?.body.cursor ?? 0) >= (came.at(-1)?.revision ?? 0) && asked.every(({ command }) => command === "look")
      })
    const last = Effect.map(world.watch.requests, (asked) => (asked.find(({ command }) => command === "look")?.payload as any)?.last)
    /** Every event of the kind that was carried. */
    const carried = (from: "notes-a" | "watch", tag: string, name: string) =>
      Effect.gen(function*() {
        const came = new Set((yield* entriesOf("inbox/brief")).map(({ id }) => id))
        return (yield* entriesOf(`steps/${from}`)).every(({ body, revision }) =>
          ((body.events ?? []) as ReadonlyArray<any>).every((said, index) => said.tag !== tag || came.has(`event:${name}:${revision}.${index}`)))
      })
    const settled = Effect.gen(function*() {
      return (yield* quiet("watch")) && (yield* carried("notes-a", "found", "full-list")) && (yield* carried("watch", "changed", "changes")) && (yield* quiet("brief"))
    })
    // The first look is made at once. It is over before the suite says what the host answers.
    await alive(until(Effect.map(Effect.all([quiet("watch"), last]), ([quiet, last]) => quiet && last !== null && last !== undefined)))
    return {
      killAtStorageCall: disk.killAt,
      send: (process, input) => {
        if (input.tag !== "poll") {
          return alive(Effect.asVoid((world as any)[process].send(input.tag, input.data, { id: input.id }) as Effect.Effect<void>))
        }
        return alive(Effect.gen(function*() {
          yield* until(quiet("watch"))
          const at = (yield* Effect.map(world.watch.requests, (asked) => (asked.find(({ command }) => command === "look")!.payload as any).at)) as number
          const now = clocks.get(dir) ?? 0
          const next = now <= at ? at : at + Math.ceil((now - at) / (5 * minute)) * 5 * minute
          const before = looks
          clocks.set(dir, next)
          yield* TestClock.setTime(next)
          yield* until(Effect.map(last, (last) => looks > before && JSON.stringify(last) === answer))
          clocks.set(dir, next + 1)
          yield* TestClock.setTime(next + 1)
        }))
      },
      settle: () => alive(until(settled)),
      said: (process) => alive(Effect.map(entriesOf(`steps/${process}`), (entries) => entries.flatMap(({ body }) => (body.events ?? []).flatMap(canonical)))),
      kill: async () => {
        disk.kill()
        await Effect.runPromise(Scope.close(scope, Exit.void).pipe(Effect.timeout("200 millis"), Effect.ignore))
        void runtime.dispose().catch(() => undefined)
      }
    }
  }
})
