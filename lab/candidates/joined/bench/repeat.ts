/** What the inbox weighs, and what a repeat of the oldest message costs. From `lab/`: node candidates/joined/bench/repeat.ts <saves> */
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Effect, Layer } from "effect"
import { Process } from "../kalfa/index.ts"
import { Notes, NotesLayer } from "../programs/Notes.ts"
import * as Disk from "../test/disk.ts"

const saves = Number(process.argv[2] ?? 1000)
const dir = mkdtempSync(join(tmpdir(), "repeat-"))
const disk = Disk.open(join(dir, "ledger.db"))
const took: Record<string, number> = {}
await Effect.runPromise(Effect.gen(function*() {
  const notes = yield* Process.make(Notes, { id: "p" })
  for (let i = 0; i < saves; i++) yield* notes.send("save", { text: `a note of a usual length, number ${i}` }, { id: `m${i}` })
  for (const i of [0, saves - 1]) {
    const start = performance.now()
    for (let n = 0; n < 5; n++) yield* notes.send("save", { text: `a note of a usual length, number ${i}` }, { id: `m${i}` })
    took[`repeat of ${i}`] = Math.round((performance.now() - start) / 5 * 10) / 10
  }
}).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(NotesLayer, disk.layer))) as Effect.Effect<void>)
disk.kill()
const db = new DatabaseSync(join(dir, "ledger.db"))
console.log(JSON.stringify({ saves, ms: took, by: db.prepare("SELECT stream, count(*) AS entries, sum(length(body)) AS bytes FROM ledger_entries GROUP BY stream").all() }))
db.close()
rmSync(dir, { recursive: true, force: true })
