import "./tap.ts"
import { tap } from "./tap.ts"
import { Effect, Layer } from "effect"
import { mkdtempSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { engine } from "../../contenders/workflow/kernel.ts"
import { Notes, NotesLive } from "../../contenders/workflow/programs/notes.ts"
const file = mkdtempSync("/tmp/look-") + "/db.sqlite"
const t = tap(file)
await Effect.runPromise(Effect.gen(function*() {
  yield* Notes.send("n1", "warm", "save", { text: "a" })
  yield* Effect.sleep(300)
  t.log = []
  yield* Notes.send("n1", "m1", "save", { text: "b" })
  console.log(t.log.map((l, i) => `${i + 1} ${l.slice(0, 130)}`).join("\n"))
  t.log = undefined
}).pipe(Effect.provide(NotesLive.pipe(Layer.provideMerge(engine(file))))) as any)
const db = new DatabaseSync(file)
for (const r of db.prepare("select cast(m.id as text) id, m.entity_type, substr(m.entity_id,1,8) e, m.kind, m.tag, m.payload, m.processed, r.payload as reply from cluster_messages m left join cluster_replies r on r.request_id = m.request_id").all() as any) console.log(JSON.stringify(r))
process.exit(0)
