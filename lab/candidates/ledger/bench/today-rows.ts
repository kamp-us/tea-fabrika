/** Which part of today's records holds the states. One save beside 100 notes, row by row. Run from `lab/`. */
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

const App = await import("../../../contenders/today/host/app.ts" as string)
const Disk = await import("../../../contenders/today/host/disk.ts" as string)
const Notes = await import("../../../contenders/today/programs/notes.fab.ts" as string)
const dir = mkdtempSync(join(tmpdir(), "today-rows-"))
const program = App.load(Notes)
const app = await App.open(Disk.open(join(dir, "l.db")), { programs: [program], start: [{ name: "p", program }] })
for (let i = 0; i < 101; i++) await app.send("p", `s${i}`, { _tag: "save", data: { text: `a note of a usual length, number ${i}` } })
await new Promise((resolve) => setTimeout(resolve, 100))
await app.kill()
const db = new DatabaseSync(join(dir, "l.db"), { readOnly: true })
const rows = db.prepare("SELECT stream, type, body FROM ledger_entries ORDER BY position DESC LIMIT 6").all() as Array<any>
const sizes = (value: any, path: string, out: Array<string>) => {
  if (typeof value !== "object" || value === null) return
  for (const [key, item] of Object.entries(value)) {
    const size = JSON.stringify(item)?.length ?? 0
    if (key === "notes" && size > 1000) out.push(`${path}.${key} ${size}`)
    else sizes(item, `${path}.${key}`, out)
  }
}
for (const row of rows.toReversed()) {
  const out: Array<string> = []
  sizes(JSON.parse(row.body), "", out)
  console.log(`${row.stream.replace(/#.*/, "")} | ${row.type} | ${row.body.length} characters | the list of notes at: ${out.join(", ") || "nowhere"}`)
}
db.close()
rmSync(dir, { recursive: true, force: true })
process.exit(0)
