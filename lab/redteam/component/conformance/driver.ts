/**
 * My own adapter. It differs from the builder's in what counts as a storage call: here every SQL statement does, BEGIN
 * and COMMIT included, and a kill closes the file in the middle of a transaction, as the end of a process would.
 */
import { join } from "node:path"
import { DatabaseSync, StatementSync } from "node:sqlite"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Effect, Exit, Layer, Scope } from "effect"
import type { Driver, Host, Said } from "../../../conformance/driver.ts"
import { Journal, type Outside, Process } from "../../../candidates/component/kalfa/index.ts"
import { Brief } from "../../../candidates/component/programs/Brief.ts"
import { Notes } from "../../../candidates/component/programs/Notes.ts"
import { Look, Watch, Worktree } from "../../../candidates/component/programs/Watch.ts"

interface Life { dead: boolean; armed: number; statements: number; die: () => void }
/** The life that owns a file handle. Handles are found by the file's path, which is new for each life. */
const lives = new Map<string, Life>()
const owner = new WeakMap<object, { readonly life: Life; readonly db: DatabaseSync }>()
let patched = false
const patch = () => {
  if (patched) return
  patched = true
  const at = (handle: object, sql: string) => {
    const own = owner.get(handle)
    if (own === undefined) return
    const { db, life } = own
    if (life.dead) throw new Error("killed")
    life.statements++
    if (--life.armed <= 0) {
      life.dead = true
      seen.kills.set(sql, (seen.kills.get(sql) ?? 0) + 1)
      db.close() // what the end of a process does to an open transaction
      life.die()
      throw new Error("killed")
    }
  }
  const prepare = DatabaseSync.prototype.prepare
  DatabaseSync.prototype.prepare = function(this: DatabaseSync, ...args: Parameters<typeof prepare>) {
    let own = owner.get(this)
    if (own === undefined) {
      const life = lives.get(this.location() ?? "")
      if (life !== undefined) owner.set(this, own = { life, db: this })
    }
    if (own?.life.dead === true) throw new Error("killed")
    const statement = prepare.apply(this, args)
    if (own !== undefined) owner.set(statement, own)
    return statement
  } as typeof prepare
  for (const name of ["all", "run", "get", "iterate"] as const) {
    const real = StatementSync.prototype[name] as (...args: Array<unknown>) => unknown
    ;(StatementSync.prototype as any)[name] = function(this: StatementSync, ...args: ReadonlyArray<unknown>) { at(this, this.sourceSQL.split(" ").slice(0, 4).join(" ")); return real.apply(this, [...args]) }
  }
}

const short = ({ id, text }: { readonly id: number; readonly text: string }) => ({ id, text })
const canonical = (event: any): ReadonlyArray<Said> => {
  const { _tag: tag, ...data } = event
  if (tag === "saved") return [{ tag, data: short(event.note) }]
  if (tag === "archived") return [{ tag, data: { id: event.note.id } }]
  if (tag === "found" || tag === "matched") return [{ tag, data: { ...data, notes: event.notes.map(short) } }]
  return ["missing", "scanned", "changed", "unmatched", "repeated"].includes(tag) ? [{ tag, data }] : []
}

/** So that a test can say the kills really fell, and where. */
export const seen = { most: 0, kills: new Map<string, number>() }
export const make = (name: string, outside: Outside.Make): Driver => ({
  name, can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  start: async (dir: string, host: Host) => {
    patch()
    const filename = join(dir, "world.db")
    let reject: () => void = () => {}
    const death = new Promise<never>((_, no) => { reject = () => no(new Error("killed")) })
    death.catch(() => undefined)
    const life: Life = { dead: false, armed: Number.POSITIVE_INFINITY, statements: 0, die: () => reject() }
    lives.set(filename, life)
    const scope = Scope.makeUnsafe()
    const context = await Effect.runPromise(Layer.buildWithScope(Layer.mergeAll(
      Journal.layerSql.pipe(Layer.provide(SqliteClient.layer({ filename }))),
      Look.layer.pipe(Layer.provide(Layer.succeed(Worktree, { changes: (folder) => Effect.promise(() => host.changes(folder)) })))
    ), scope))
    const run = <A>(effect: Effect.Effect<A, any, any>): Promise<A> => life.dead ? Promise.reject(new Error("killed"))
      : Promise.race([Effect.runPromise(effect.pipe(Effect.provideContext(context), Effect.provideService(Scope.Scope, scope)) as Effect.Effect<A>), death])
    const world = await run(Effect.gen(function*() {
      const notes = yield* Process.make(Notes, { id: "notes-a", outside })
      const other = yield* Process.make(Notes, { id: "notes-b", outside })
      const watch = yield* Process.make(Watch, { id: "watch", props: { folder: "repo", everyMillis: 86_400_000 }, outside })
      const brief = yield* Process.make(Brief, { id: "brief", outside })
      yield* Process.connect(notes, brief, { found: "heard" })
      yield* Process.connect(watch, brief, { changed: "changed" })
      return { "notes-a": notes, "notes-b": other, watch, brief } as Record<string, Process.Process<any>>
    }))
    const log = (process: string) => run(Effect.gen(function*() {
      const journal = yield* Journal.Journal
      const out: Array<Process.Entry> = []
      for (let last = 0;;) {
        const rows = yield* journal.read(process, last)
        if (rows.length === 0) return out
        out.push(...rows.map((row) => JSON.parse(row.body) as Process.Entry))
        last = rows.at(-1)!.seq
      }
    }))
    const settle = async () => {
      for (;;) {
        await run(world["watch"]!.idle)
        const sent = async (from: string, tag: string) => (await log(from)).flatMap((entry) => entry.events ?? []).filter((event) => (event as any)._tag === tag).length
        const want = await sent("notes-a", "found") + await sent("watch", "changed")
        if ((await log("brief")).filter((entry) => entry.from !== undefined).length === want) return
        await new Promise((resolve) => setImmediate(resolve))
      }
    }
    // The first poll is due at once.
    while ((await run(world["watch"]!.model) as { next: { due: number } }).next.due === 0) await new Promise((resolve) => setImmediate(resolve))
    await settle()
    return {
      send: async (process, { data, id, tag }) => {
        const before = life.statements
        await run(world[process]!.send({ _tag: tag, ...(data as object) }, { id }))
        seen.most = Math.max(seen.most, life.statements - before)
      },
      settle,
      said: async (process) => (await log(process)).flatMap((entry) => (entry.events ?? []).flatMap(canonical)),
      kill: async () => {
        if (!life.dead) life.armed = 0
        life.dead = true
        life.die()
        await Effect.runPromise(Effect.ignoreCause(Scope.close(scope, Exit.void)))
        lives.delete(filename)
      },
      killAtStorageCall: (n) => { life.armed = n }
    }
  }
})
