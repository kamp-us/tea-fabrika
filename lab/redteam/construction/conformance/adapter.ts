/**
 * The construction form under the shared suite, by someone who did not build it. It shares no code with the author's adapter:
 *
 * - What was said, and whether a delivery is done, is read with plain SQL from the ledger's file, past the kernel.
 * - The disk is mine. It counts every statement sent to SQLite, reads too, and can cut BEFORE a statement, or AFTER it: a commit that was
 *   kept and whose answer nobody heard.
 * - `poll` has no input in Watch: the test clock moves by one interval, and the round is over when the next time is on file.
 */
import { DatabaseSync } from "node:sqlite"
import { join } from "node:path"

import * as SqliteLedger from "@kalfa/ledger/sqlite"
import { Effect, Exit, Layer, ManagedRuntime, Scope } from "effect"
import { TestClock } from "effect/testing"

import type { Driver, Said } from "../../../conformance/driver.ts"
import { Connection, Process } from "../../../findings/construction/kalfa/index.ts"
import { Brief, BriefLayer } from "../../../findings/construction/programs/Brief.ts"
import { Notes, NotesLayer } from "../../../findings/construction/programs/Notes.ts"
import { Watch, WatchLayer, Worktree } from "../../../findings/construction/programs/Watch.ts"

export type Cut = "before" | "after"
export const count = { kills: 0, starts: 0 }
const dead = () => new Error("this copy was killed")

const openDisk = (file: string, cut: Cut) => {
  const db = new DatabaseSync(file)
  let left = Number.POSITIVE_INFINITY
  let gone = false
  let tell = () => {}
  const died = new Promise<never>((_, reject) => (tell = () => reject(dead())))
  died.catch(() => undefined)
  const kill = () => {
    if (gone) return
    gone = true
    db.close()
    tell()
  }
  const guarded = <A>(work: () => A): A => {
    if (gone) throw dead()
    left -= 1
    if (left > 0) return work()
    count.kills += 1
    if (cut === "after") work()
    kill()
    throw dead()
  }
  const sqlite: SqliteLedger.NodeSqlite = {
    get isTransaction() { return !gone && db.isTransaction },
    prepare: (sql) => {
      if (gone) throw dead()
      const statement = db.prepare(sql)
      return { all: (...params) => guarded(() => statement.all(...params) as ReadonlyArray<Readonly<Record<string, unknown>>>) }
    },
    exec: (sql) => guarded(() => db.exec(sql))
  }
  return { layer: SqliteLedger.layer(SqliteLedger.fromNodeSqlite(sqlite)), kill, died, gone: () => gone, arm: (n: number) => void (left = n) }
}

const round = 5 * 60_000
const clocks = new Map<string, number>()
const canonical = (tag: string, event: any): ReadonlyArray<Said> => {
  if (tag === "saved" || tag === "archived") return [{ tag, data: { id: event.note.id, text: event.note.text } }]
  return ["undone", "redone", "nothingToUndo", "nothingToRedo"].includes(tag) ? [] : [{ tag, data: event }]
}

export const driver = (cut: Cut): Driver => ({
  name: `construction, a checker's adapter, cut ${cut} a statement`,
  can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  async start(dir, host) {
    count.starts += 1
    const file = join(dir, "ledger.db")
    const disk = openDisk(file, cut)
    const runtime = ManagedRuntime.make(
      Layer.mergeAll(NotesLayer, WatchLayer, BriefLayer).pipe(
        Layer.provide(Layer.succeed(Worktree, { changes: (folder) => Effect.promise(() => host.changes(folder)) })),
        Layer.provideMerge(disk.layer),
        Layer.provideMerge(TestClock.layer())
      )
    )
    const scope = Effect.runSync(Scope.make())
    const orDead = <A>(work: Promise<A>): Promise<A> => {
      work.catch(() => undefined)
      return Promise.race([work, disk.died])
    }
    const processes: Record<string, Process.Process<any>> = await orDead(runtime.runPromise(Effect.gen(function*() {
      yield* TestClock.setTime(clocks.get(dir) ?? 0)
      const a = yield* Process.make(Notes, { id: "notes-a" })
      const b = yield* Process.make(Notes, { id: "notes-b" })
      const watch = yield* Process.make(Watch, { id: "watch", args: { folder: "repo" } })
      const brief = yield* Process.make(Brief, { id: "brief" })
      yield* Connection.make({ from: a, event: "found", to: brief, input: "heard" })
      yield* Connection.make({ from: watch, event: "changed", to: brief, input: "changed" })
      return { "notes-a": a, "notes-b": b, watch, brief } as never
    }).pipe(Scope.provide(scope))))

    // A connection of its own to the same file: it sees what is committed, and nothing else.
    const eye = new DatabaseSync(file, { readOnly: true })
    const steps = eye.prepare("SELECT revision, type, body FROM ledger_entries WHERE stream = ? ORDER BY revision")
    const inbox = eye.prepare("SELECT revision FROM ledger_entries WHERE stream = 'inbox/brief' AND id = ?")
    const read = (process: string) => (steps.all(`steps/${process}`) as any[]).map(({ body, revision }) => ({ revision, body: JSON.parse(body) }))
    const due = () => read("watch").flatMap(({ body }) => body.changes ?? []).findLast((change) => change.state === "scan/next-run")?.patch.set ?? -1
    const delivered = () => {
      const handled = read("brief").at(-1)?.body.cursor ?? 0
      return ([["notes-a", "found", "heard"], ["watch", "changed", "changed"]] as const).every(([from, tag, input]) =>
        read(from).every(({ body, revision }) => (body.events ?? []).every((said: any, i: number) => {
          if (said.tag !== tag) return true
          const at = (inbox.get(`event:${from}.${revision}.${i}:${input}`) as any)?.revision
          return at !== undefined && at <= handled
        })))
    }
    const until = async (ready: () => boolean) => {
      while (true) {
        if (disk.gone()) throw dead()
        if (ready()) return
        await new Promise((resolve) => setImmediate(resolve))
      }
    }
    await until(() => due() > (clocks.get(dir) ?? 0))
    return {
      killAtStorageCall: disk.arm,
      async send(process, { data, id, tag }) {
        if (disk.gone()) throw dead()
        if (tag !== "poll") return void (await orDead(runtime.runPromise(processes[process]!.send(tag as never, data as never, { id }) as Effect.Effect<unknown>)))
        const now = (clocks.get(dir) ?? 0) + round
        clocks.set(dir, now)
        await orDead(runtime.runPromise(TestClock.setTime(now)))
        await until(() => due() > now)
      },
      settle: () => until(delivered),
      said: async (process) => {
        if (disk.gone()) throw dead()
        return read(process).flatMap(({ body }) => (body.events ?? []).flatMap(({ event, tag }: any) => canonical(tag, event)))
      },
      async kill() {
        disk.kill()
        eye.close()
        await Effect.runPromise(Scope.close(scope, Exit.void).pipe(Effect.timeout("200 millis"), Effect.ignore))
        void runtime.dispose().catch(() => undefined)
      }
    }
  }
})
