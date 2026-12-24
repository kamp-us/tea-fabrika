/**
 * This candidate behind the shared suite's interface, on a SQLite file. Every journal call counts as one storage call,
 * and an append is one SQL transaction. A killed copy's calls never answer, as a dead process's never do.
 */
import { join } from "node:path"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Effect, Exit, Layer, Scope } from "effect"
import type { Driver, Host, Said } from "../../../conformance/driver.ts"
import { Journal, type Outside, Process } from "../kalfa/index.ts"
import { Brief } from "../programs/Brief.ts"
import { Notes } from "../programs/Notes.ts"
import { Look, Watch, Worktree } from "../programs/Watch.ts"

const note = ({ id, text }: { id: number; text: string }) => ({ id, text })
const canonical = (event: any): ReadonlyArray<Said> => {
  switch (event._tag) {
    case "saved": return [{ tag: "saved", data: note(event.note) }]
    case "found": return [{ tag: "found", data: { text: event.text, notes: event.notes.map(note) } }]
    case "archived": return [{ tag: "archived", data: { id: event.note.id } }]
    case "matched": return [{ tag: "matched", data: { path: event.path, notes: event.notes.map(note) } }]
    case "missing": case "scanned": case "changed": case "unmatched": case "repeated": {
      const { _tag, ...data } = event
      return [{ tag: _tag, data }]
    }
    default: return []
  }
}

export interface Choices {
  readonly outside?: Outside.Make
  /** An armed kill falls right after the bytes landed, and not right before the call. */
  readonly afterLanding?: boolean
  readonly memory?: Map<string, Journal.MemoryStore>
}
export const make = (name: string, choices: Choices = {}): Driver => ({
  name,
  can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  start: async (dir: string, host: Host) => {
    let dead = false
    let armed = Number.POSITIVE_INFINITY
    let died: () => void = () => {}
    const death = new Promise<never>((_, reject) => died = () => reject(new Error("this copy was killed")))
    death.catch(() => undefined)
    const scope = Scope.makeUnsafe()
    const guard = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.suspend(() => {
      if (dead) return Effect.never
      if (--armed > 0) return effect
      const die = Effect.suspend(() => { dead = true; died(); return Effect.never })
      return choices.afterLanding === true ? Effect.andThen(Effect.exit(effect), die) : die
    })
    const real = choices.memory === undefined
      ? Journal.layerSql.pipe(Layer.provide(SqliteClient.layer({ filename: join(dir, "journal.db") })))
      : Journal.layerMemory(choices.memory.get(dir) ?? (choices.memory.set(dir, new Map()), choices.memory.get(dir)))
    const journal = Layer.effect(Journal.Journal, Effect.map(Journal.Journal, (inner) => Journal.Journal.of({
      open: (process) => guard(inner.open(process)),
      append: (process, rows, snapshot) => guard(inner.append(process, rows, snapshot)),
      find: (process, ids) => guard(inner.find(process, ids)),
      read: (process, after) => guard(inner.read(process, after))
    }))).pipe(Layer.provide(real))
    const look = Look.layer.pipe(Layer.provide(Layer.succeed(Worktree, { changes: () => Effect.promise(() => host.changes("repo")) })))
    const context = await Effect.runPromise(Layer.buildWithScope(Layer.mergeAll(journal, look), scope))
    const run = <A>(effect: Effect.Effect<A, any, any>): Promise<A> =>
      Promise.race([Effect.runPromise(effect.pipe(Effect.provideContext(context), Effect.provideService(Scope.Scope, scope)) as Effect.Effect<A>), death])
    const outside = choices.outside === undefined ? {} : { outside: choices.outside }
    const world = await run(Effect.gen(function*() {
      const notesA = yield* Process.make(Notes, { id: "notes-a", ...outside })
      const notesB = yield* Process.make(Notes, { id: "notes-b", ...outside })
      const watch = yield* Process.make(Watch, { id: "watch", props: { folder: "repo", everyMillis: 86_400_000 }, ...outside })
      const brief = yield* Process.make(Brief, { id: "brief", ...outside })
      yield* Process.connect(notesA, brief, { found: "heard" })
      yield* Process.connect(watch, brief, { changed: "changed" })
      return { "notes-a": notesA, "notes-b": notesB, watch, brief } as Record<string, Process.Process<any>>
    }))
    const history = async (process: string): Promise<ReadonlyArray<any>> => run(Effect.gen(function*() {
      const journal = yield* Journal.Journal
      const rows: Array<Journal.Row> = []
      for (let page = yield* journal.read(process, 0); page.length > 0; page = yield* journal.read(process, page.at(-1)!.seq)) rows.push(...page)
      return rows.map((row) => ({ seq: row.seq, ...JSON.parse(row.body) }))
    }))
    // The first poll is due at once. Let it end before the suite's first operation.
    const settle = async () => {
      for (;;) {
        for (const each of Object.values(world)) await run(each.idle)
        let behind = false
        for (const [from, tag, wire] of [["notes-a", "found", "found->heard"], ["watch", "changed", "changed->changed"]] as const) {
          const cursor = world["brief"]!.saved.value.cursors.get(JSON.stringify([from, wire]))
          const last = (await history(from)).flatMap((entry) => (entry.events ?? []).map((event: any, index: number) => ({ seq: entry.seq, index, tag: event._tag }))).filter((event) => event.tag === tag).at(-1)
          if (last !== undefined && (cursor === undefined || cursor.seq < last.seq || (cursor.seq === last.seq && cursor.index < last.index))) behind = true
        }
        if (!behind) return
        await new Promise((resolve) => setImmediate(resolve))
      }
    }
    while ((await run(world["watch"]!.model) as { next: { due: number } }).next.due === 0) await new Promise((resolve) => setImmediate(resolve))
    await settle()
    return {
      send: (process, input) => run(world[process]!.send({ _tag: input.tag, ...(input.data as object) }, { id: input.id })).then(() => undefined),
      settle,
      said: async (process) => (await history(process)).flatMap((entry) => (entry.events ?? []).flatMap(canonical)),
      kill: async () => { dead = true; died(); void Effect.runFork(Scope.close(scope, Exit.void)) },
      killAtStorageCall: (n) => { armed = n }
    }
  }
})
