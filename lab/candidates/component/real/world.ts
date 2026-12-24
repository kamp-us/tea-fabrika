/**
 * One operating system process with the whole world on one SQLite file. `node world.ts <file> <mode> <prefix> <from> <to>`
 *
 * - `work`: Notes, Watch and Brief with their wires. Saves notes, asks for a full list now and then, and Watch looks every
 *   5 ms at a host whose changes are numbered by a file. Prints `ack <n>` once a save is saved.
 * - `notes`: only Notes, and opens again when another copy took over.
 * - `look`: prints what a fresh start finds.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Effect, Layer } from "effect"
import { Journal, Process } from "../kalfa/index.ts"
import { Brief } from "../programs/Brief.ts"
import { Message, Notes } from "../programs/Notes.ts"
import { Look, Watch, Worktree } from "../programs/Watch.ts"

const [file, mode, prefix, from, to] = process.argv.slice(2) as [string, string, string, string, string]
const size = () => { try { return readFileSync(`${file}.asked`).length } catch { return 0 } }
const worktree = Layer.succeed(Worktree, {
  changes: () => Effect.sync(() => {
    appendFileSync(`${file}.asked`, "x")
    return [{ path: "src/a.ts", change: `c${Math.floor(size() / 3)}` }]
  })
})
const layer = Layer.mergeAll(
  Journal.layerSql.pipe(Layer.provide(SqliteClient.layer({ filename: file }))),
  Look.layer.pipe(Layer.provide(worktree))
)
const work = Effect.gen(function*() {
  const notes = yield* Process.make(Notes, { id: "notes" })
  const watch = yield* Process.make(Watch, { id: "watch", props: { folder: ".", everyMillis: 5 } })
  const brief = yield* Process.make(Brief, { id: "brief" })
  yield* Process.connect(notes, brief, { found: "heard" })
  yield* Process.connect(watch, brief, { changed: "changed" })
  console.log("open")
  for (let n = Number(from); n < Number(to); n++) {
    yield* notes.send(Message.save({ text: `${prefix}${n} src/a.ts` }), { id: `${prefix}${n}` })
    console.log(`ack ${prefix}${n}`)
    if (n % 5 === 0) yield* notes.send(Message.find({ text: "" }), { id: `find-${prefix}${n}` })
  }
})
const alone = (n: number): Effect.Effect<void, unknown, Journal.Journal> => n >= Number(to) ? Effect.void : Effect.scoped(Effect.gen(function*() {
  const notes = yield* Process.make(Notes, { id: "notes" })
  let at = n
  yield* Effect.gen(function*() {
    for (; at < Number(to); at++) {
      yield* notes.send(Message.save({ text: `${prefix}${at}` }), { id: `${prefix}${at}` })
      console.log(`ack ${prefix}${at}`)
      yield* Effect.sleep(1)
    }
  }).pipe(Effect.catchTag("Closed", (error) => Effect.sync(() => console.log(`closed ${error.reason}`))))
  return at
})).pipe(
  Effect.catchTag("JournalError", () => Effect.succeed(n)),
  Effect.flatMap(alone)
)
const look = Effect.gen(function*() {
  const journal = yield* Journal.Journal
  const all = (id: string) => Effect.gen(function*() {
    const rows: Array<Process.Entry> = []
    for (let page = yield* journal.read(id, 0); page.length > 0; page = yield* journal.read(id, page.at(-1)!.seq)) rows.push(...page.map((row) => JSON.parse(row.body)))
    return rows
  })
  if (mode === "look-all") {
    const watch = yield* Process.make(Watch, { id: "watch", props: { folder: ".", everyMillis: 86_400_000 } })
    const brief = yield* Process.make(Brief, { id: "brief" })
    const notes = yield* Process.make(Notes, { id: "notes" })
    yield* watch.idle
    yield* Process.connect(watch, brief, { changed: "changed" })
    yield* Process.connect(notes, brief, { found: "heard" })
    yield* Effect.sleep(300)
  }
  const notes = yield* Process.make(Notes, { id: "notes" })
  const model = yield* notes.model
  writeFileSync(`${file}.seen`, JSON.stringify({ notes: model.notes, next: model.ids.next, notesLog: yield* all("notes"), watchLog: yield* all("watch"), briefLog: yield* all("brief") }))
})
Effect.runPromise(Effect.scoped(mode === "work" ? work : mode === "notes" ? alone(Number(from)) : look).pipe(Effect.provide(layer)) as Effect.Effect<void>)
  .then(() => process.exit(0), (error) => { console.error(String(error)); process.exit(1) })
