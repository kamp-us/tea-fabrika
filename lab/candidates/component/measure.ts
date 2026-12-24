/** What a step costs on a SQLite file. `node --no-warnings --expose-gc measure.ts <case>`; `all` runs each in a process of its own. */
import { execFileSync } from "node:child_process"
import { mkdtempSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Effect, Layer } from "effect"
import { Journal, Outside, Process } from "./kalfa/index.ts"
import * as Undo from "./lib/Undo.ts"
import { Message, Notes, Plain } from "./programs/Notes.ts"

const cases = ["grow-1000", "grow-10000", "grow-undo-1000", "grow-undo-10000", "edit-10000", "grow-1000-owned"]
const which = process.argv[2] ?? "all"
if (which === "all") {
  for (const each of cases) execFileSync(process.execPath, ["--no-warnings", "--expose-gc", import.meta.filename, each], { stdio: "inherit" })
} else {
  const count = Number(/\d+/.exec(which)![0])
  const program = which.includes("undo") ? Notes : Plain as unknown as typeof Notes
  const outside = which.endsWith("owned") ? { outside: Outside.owned } : {}
  const file = join(mkdtempSync(join(tmpdir(), "measure-")), "db")
  const layer = Journal.layerSql.pipe(Layer.provide(SqliteClient.layer({ filename: file })))
  const run = <A, E>(effect: Effect.Effect<A, E, Journal.Journal | import("effect").Scope.Scope>) => Effect.runPromise(effect.pipe(Effect.scoped, Effect.provide(layer)))
  const times: Array<number> = []
  await run(Effect.gen(function*() {
    const process = yield* Process.make(program, { id: "n", ...outside })
    if (which.startsWith("edit")) yield* Effect.forEach(Array.from({ length: 100 }), (_, n) => process.send(Message.save({ text: `note ${n}` })), { concurrency: "unbounded" })
    for (let n = 0; n < count; n++) {
      const from = performance.now()
      if (which.startsWith("edit")) yield* process.send(n % 2 === 0 ? Message.archive({ id: 1 + (n / 2) % 100 }) : Message.save({ text: `note ${n}` }))
      else yield* process.send(Message.save({ text: `note number ${n} of the list` }))
      times.push(performance.now() - from)
    }
  }))
  const at = (from: number) => { const some = times.slice(from, from + Math.min(200, count)).sort((a, b) => a - b); return some[some.length >> 1]!.toFixed(2) }
  const opened = performance.now()
  await run(Process.make(program, { id: "n", ...outside }))
  const open = performance.now() - opened
  if (which.includes("undo")) {
    const from = performance.now()
    await run(Effect.flatMap(Process.make(program, { id: "n" }), (process) => process.send(Undo.Message.undo())))
    console.log(`  open and one undo ${(performance.now() - from).toFixed(0)} ms`)
  }
  globalThis.gc?.()
  console.log(`${which.padEnd(18)} total ${(times.reduce((a, b) => a + b, 0) / 1000).toFixed(1)} s | a step: first ${at(0)} ms, last ${at(times.length - 200)} ms | file ${(statSync(file).size / 1048576).toFixed(1)} MiB | open ${open.toFixed(0)} ms`)
}
