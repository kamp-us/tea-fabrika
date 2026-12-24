// What a one-laptop user drags in. node --no-warnings redteam/workflow/cost.ts   (from lab/, under a minute)
import { Effect, Layer } from "effect"
import { mkdtempSync, statSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

const mode = process.argv[2]
const ms = (from: number) => Math.round((performance.now() - from) * 10) / 10
if (mode) {
  const dir = process.argv[3]!
  const t0 = performance.now()
  const out: Record<string, unknown> = {}
  const many = (n: number, one: (i: number) => Effect.Effect<any, any, any>) =>
    Effect.gen(function*() {
      const t = performance.now()
      for (let i = 0; i < n; i++) yield* one(i)
      return Math.round(ms(t) / n * 100) / 100
    })
  if (mode === "workflow") {
    const { engine } = await import("../../contenders/workflow/kernel.ts")
    const { Notes, NotesLive } = await import("../../contenders/workflow/programs/notes.ts")
    out["import ms"] = ms(t0)
    const t1 = performance.now()
    await Effect.runPromise(Effect.gen(function*() {
      out["build layer ms"] = ms(t1)
      yield* Notes.send("n", `first-${Date.now()}`, "find", { text: "" })
      out["to first answer ms"] = ms(t1)
      if (process.argv[4]) {
        out["ms per find, 500 in a row"] = yield* many(500, (i) => Notes.send("n", `x${i}`, "find", { text: "zz" }))
        const cpu = process.cpuUsage()
        yield* Effect.sleep(5000)
        const used = process.cpuUsage(cpu)
        out["idle cpu ms per second"] = Math.round((used.user + used.system) / 5000 * 10) / 10
      }
    }).pipe(Effect.provide(NotesLive.pipe(Layer.provideMerge(engine(join(dir, "db")))))) as any)
  } else {
    const { Process } = await import("../../contenders/ideal/kalfa/index.ts")
    const JournalSql = await import("../../contenders/ideal/kalfa/JournalSql.ts")
    const { Notes } = await import("../../contenders/ideal/programs/Notes.ts")
    const { SqliteClient } = await import("@effect/sql-sqlite-node")
    out["import ms"] = ms(t0)
    const t1 = performance.now()
    await Effect.runPromise(Effect.gen(function*() {
      out["build layer ms"] = ms(t1)
      const p: any = yield* Process.make(Notes, { id: "n" })
      yield* p.send.find({ text: "" }, { id: `first-${Date.now()}` })
      out["to first answer ms"] = ms(t1)
      if (process.argv[4]) {
        out["ms per find, 500 in a row"] = yield* many(500, (i) => p.send.find({ text: "zz" }, { id: `x${i}` }))
        const cpu = process.cpuUsage()
        yield* Effect.sleep(5000)
        const used = process.cpuUsage(cpu)
        out["idle cpu ms per second"] = Math.round((used.user + used.system) / 5000 * 10) / 10
      }
    }).pipe(Effect.provide(JournalSql.layer.pipe(Layer.provide(SqliteClient.layer({ filename: join(dir, "db") })))) as any) as any)
  }
  out["rss MB"] = Math.round(process.memoryUsage().rss / 1e6)
  console.log(JSON.stringify(out))
  process.exit(0)
}
for (const model of ["workflow", "ideal"]) {
  const dir = mkdtempSync("/tmp/cost-")
  const life = (...more: Array<string>) =>
    spawnSync(process.execPath, ["--no-warnings", import.meta.filename, model, dir, ...more], { encoding: "utf8" }).stdout.trim()
  console.log(model, "\n  first start  ", life(), "\n  second start ", life(), "\n  500 inputs   ", life("many"), "\n  start after  ", life())
  const db = new DatabaseSync(join(dir, "db"))
  const names = (type: string) => (db.prepare(`SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%'`).all(type) as Array<any>).map((r) => r.name)
  console.log("  tables", names("table").map((n) => `${n}=${(db.prepare(`SELECT count(*) AS n FROM ${n}`).get() as any).n}`).join(" "), "| indexes", names("index").length, "| bytes", statSync(join(dir, "db")).size)
}
