// Probe: what the engine keeps per input.  node probes/03-history-size.ts   (from lab/)
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { mkdtempSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { engine } from "../kernel.ts"
import { Notes, NotesLive } from "../programs/notes.ts"

const file = join(mkdtempSync(join(tmpdir(), "wf-")), "db.sqlite")
const N = 200
Effect.runPromise(Effect.gen(function*() {
  const started = Date.now()
  for (let i = 0; i < N; i++) yield* Notes.send("n1", `m${i}`, "save", { text: `note ${i}` })
  const millis = Date.now() - started
  const sql = yield* SqlClient.SqlClient
  const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`
  const counts: Record<string, number> = {}
  for (const { name } of tables) {
    counts[name] = (yield* sql.unsafe<{ n: number }>(`SELECT count(*) AS n FROM ${name}`))[0]!.n
  }
  console.log(JSON.stringify({ inputs: N, millisPerInput: millis / N, rows: counts, fileBytes: statSync(file).size }))
}).pipe(Effect.provide(NotesLive.pipe(Layer.provideMerge(engine(file)))))).then(() => process.exit(0), (e) => {
  console.error(e)
  process.exit(1)
})
