/**
 * What a step costs on a SQLite file at real sizes. `node --no-warnings --expose-gc measure/size.ts <case>`, or `all`.
 * Written is what SQLite was given to write (the text of the entries and snapshots), not only what stays in the file.
 */
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Effect, Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Journal, Outside, Process } from "../../../candidates/component/kalfa/index.ts"
import * as Undo from "../../../candidates/component/lib/Undo.ts"

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean })
const M = UiSchema.TaggedEnum({ fill: { count: Schema.Int, size: Schema.Int }, save: { text: Schema.String }, archive: { id: Schema.Int }, tick: {}, ask: { n: Schema.Int }, told: { path: Schema.String }, asked: {} })
const Slow = Command.make("Slow", { args: { n: Schema.Int } }, () => Effect.never as Effect.Effect<ReturnType<typeof M.asked>>)
const Plain = Component.define({ name: "Big", model: Schema.Struct({ notes: Schema.Array(Note), told: Schema.Record(Schema.String, Schema.String), n: Schema.Int }), message: M }).logic({
  init: () => ({ notes: [], told: {}, n: 0 }),
  update: {
    fill: ($, { count, size }) => $.evolve({
      notes: Array.from({ length: count }, (_, id) => ({ id, text: `${id} `.padEnd(size, "x"), archived: false })),
      told: Object.fromEntries(Array.from({ length: count }, (_, id) => [`src/${id}.ts`, "1".padEnd(20, "0")]))
    }),
    save: ($, { text }) => $.evolve({ notes: (all) => [...all, { id: all.length, text, archived: false }] }),
    archive: ($, { id }) => $.evolve({ notes: (all) => all.map((note) => note.id === id ? { ...note, archived: true } : note) }),
    tick: ($) => $.evolve({ n: (n) => n + 1 }),
    told: ($, { path }) => $.evolve({ told: (told) => ({ ...told, [path]: "2" }) }),
    ask: ($, { n }) => $.evolve({ n: (n) => n + 1 }).run(Slow.make({ n })),
    asked: ($) => $.model
  }
})
const sizes: ReadonlyArray<readonly [string, number, number]> = [["1,000 x 60 B", 1_000, 60], ["10,000 x 60 B", 10_000, 60], ["10,000 x 600 B", 10_000, 600], ["100,000 x 60 B", 100_000, 60]]
const cases = [...sizes.flatMap(([name]) => [`plain|${name}`, `undo|${name}`]), "waiting|0", "waiting|1", "waiting|20", "waiting|100"]
const which = process.argv[2] ?? "all"
const median = (times: ReadonlyArray<number>) => { const all = [...times].sort((a, b) => a - b); return all[all.length >> 1]!.toFixed(2).padStart(8) }
const mib = (n: number) => `${(n / 1048576).toFixed(1)} MiB`
if (which === "all") for (const each of cases) execFileSync(process.execPath, ["--no-warnings", "--expose-gc", import.meta.filename, each], { stdio: "inherit" })
else {
  const [kind, name] = which.split("|") as [string, string]
  const dir = mkdtempSync(join(tmpdir(), "size-")), file = join(dir, "db")
  let written = 0
  const layer = Layer.effect(Journal.Journal, Effect.map(Journal.Journal, (inner) => Journal.Journal.of({ ...inner,
    append: (id, rows, snapshot) => { written += rows.reduce((sum, row) => sum + row.body.length, snapshot?.body.length ?? 0); return inner.append(id, rows, snapshot) }
  }))).pipe(Layer.provide(Journal.layerSql.pipe(Layer.provide(SqliteClient.layer({ filename: file })))))
  const program = (kind === "undo" ? Undo.of(Plain) : Plain) as typeof Plain
  const run = <A, E>(effect: Effect.Effect<A, E, Journal.Journal | import("effect").Scope.Scope>) => Effect.runPromise(effect.pipe(Effect.scoped, Effect.provide(layer)))
  const options = { id: "b", outside: Outside.owned }
  if (kind === "waiting") {
    const waiting = Number(name)
    await run(Effect.gen(function*() {
      const p = yield* Process.make(program, options)
      yield* p.send(M.fill({ count: 10_000, size: 60 }))
      for (let n = 0; n < waiting; n++) yield* p.send(M.ask({ n }))
      written = 0
      const times: Array<number> = []
      // Enough small steps to make the entries outgrow 16 KiB and the last snapshot at least once.
      for (let n = 0; n < 400; n++) { const from = performance.now(); yield* p.send(M.archive({ id: n })); times.push(performance.now() - from) }
      yield* p.send(M.fill({ count: 10_000, size: 61 }))
      yield* p.send(M.fill({ count: 10_000, size: 62 }))
      console.log(`${name.padStart(3)} waiting Commands, Model of 10,000 notes | a step ${median(times)} ms | written ${mib(written)}`)
    }))
  } else {
    const [, count, size] = sizes.find(([each]) => each === name)!
    let line = `${kind.padEnd(5)} ${name.padEnd(15)}`
    await run(Effect.gen(function*() {
      const p = yield* Process.make(program, options)
      yield* p.send(M.fill({ count, size }))
      line += ` | Model ${mib(JSON.stringify(yield* p.model).length)}`
      const steps = count >= 100_000 ? 30 : 100
      for (const [what, message] of [["tick", () => M.tick()], ["save", () => M.save({ text: "new" })], ["archive", (n: number) => M.archive({ id: n * 7 })], ["told", (n: number) => M.told({ path: `src/${n * 7}.ts` })]] as const) {
        const times: Array<number> = []
        written = 0
        for (let n = 0; n < steps; n++) { const from = performance.now(); yield* p.send(message(n)); times.push(performance.now() - from) }
        line += ` | ${what}${median(times)} ms ${Math.round(written / steps)} B`
      }
    }))
    const from = performance.now()
    await run(Process.make(program, options))
    console.log(`${line} | open ${(performance.now() - from).toFixed(0)} ms`)
  }
  rmSync(dir, { recursive: true })
}
