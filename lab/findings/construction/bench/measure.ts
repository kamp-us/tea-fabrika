/**
 * The ledger candidate's bench on the construction form: short notes saved one after another through the front door, on the
 * same SQLite ledger with the same settings. Run from `lab/`:
 *
 *   node findings/construction/bench/measure.ts <plain|undo> <saves> [OFF|FULL]
 */
import { mkdtempSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { Array, Effect, Exit, Layer, ManagedRuntime, Schema, Scope, Stream } from "effect"

import { Process, Program, State } from "../kalfa/index.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"
import * as Full from "../programs/Notes.ts"
import * as Disk from "../../../candidates/ledger/test/disk.ts"

const Note = Full.Note
const Kept = Schema.Array(Note).pipe(Schema.withConstructorDefault(Effect.succeed([])))
/** Notes without a library, and with Sequence and an Undo of 20 steps, as the ledger candidate's bench has them. */
const find = { found: { count: Schema.Int } }
const Bare = Program.make("notes", { inputs: { save: Full.Notes.inputs.save, count: {} }, events: { saved: Full.Notes.events.saved, ...find } })
const WithUndo = Program.make("notes", {
  inputs: { save: Full.Notes.inputs.save, count: {}, ...Undo.inputs },
  events: { saved: Full.Notes.events.saved, ...find, ...Undo.events }
})
const counting = (notes: State.State<ReadonlyArray<Full.Note>>) => () => Effect.flatMap(State.get(notes), (all) => Bare.emit("found", { count: all.length }))
const keep = (notes: State.State<ReadonlyArray<Full.Note>>, note: Full.Note) =>
  Effect.andThen(State.update(notes, Array.append(note)), Bare.emit("saved", { note }))
const plain = Bare.toLayer(Effect.gen(function*() {
  const notes = yield* State.make("notes", Kept)
  return {
    save: ({ text }) => Effect.flatMap(State.get(notes), (all) => keep(notes, new Note({ id: all.length + 1, text, archived: false }))),
    count: counting(notes)
  }
}))
const undo = WithUndo.toLayer(Effect.gen(function*() {
  const notes = yield* State.make("notes", Kept)
  const ids = yield* Sequence.make("note-ids")
  const undo = yield* Undo.make({ depth: 20 })
  return undo.around({
    save: ({ text }: { readonly text: string }) => Effect.flatMap(ids.next, (id) => keep(notes, new Note({ id, text, archived: false }))),
    count: counting(notes)
  })
}))

const [mode, count, synchronous] = [process.argv[2] ?? "plain", Number(process.argv[3] ?? 100), process.argv[4] ?? "OFF"]
const dir = mkdtempSync(join(tmpdir(), "bridge-measure-"))
const file = join(dir, "ledger.db")
const ms = (from: number) => Math.round((performance.now() - from) * 10) / 10
const start = async () => {
  const disk = Disk.open(file, { synchronous: synchronous as "OFF" })
  const runtime = ManagedRuntime.make(Layer.provideMerge(mode === "undo" ? undo : plain, disk.layer))
  const scope = Effect.runSync(Scope.make())
  await runtime.runPromise(Effect.void)
  const from = performance.now()
  const p = await runtime.runPromise(Scope.provide(Process.make((mode === "undo" ? WithUndo : Bare) as typeof Bare, { id: "p" }), scope))
  return { p, opened: ms(from), run: runtime.runPromise.bind(runtime), stop: () => Effect.runPromise(Scope.close(scope, Exit.void)).then(() => disk.kill()) }
}
const first = await start()
const begun = performance.now()
const times: Array<number> = []
for (let i = 0; i < count; i++) {
  const from = performance.now()
  await first.run(first.p.send("save", { text: `a note of a usual length, number ${i}` }, { id: `s${i}` }))
  times.push(performance.now() - from)
}
const saves = ms(begun)
const last = times.slice(-20).toSorted((a, b) => a - b)[Math.floor(Math.min(20, times.length) / 2)]!
const size = statSync(file).size
const read = performance.now()
await first.run(Stream.runDrain(Stream.take(first.p.events, count)))
const events = ms(read)
await first.stop()
const again = await start()
const [held] = await again.run(again.p.send("count", {}))
if (held?._tag !== "found" || held.count !== count) throw new Error(`${JSON.stringify(held)} after opening again`)
await again.stop()
rmSync(dir, { recursive: true, force: true })
console.log(JSON.stringify({ mode, saves: count, synchronous, file_mb: size / 1e6, all_saves_ms: saves, step_ms: Math.round(last * 100) / 100, open_again_ms: again.opened, read_events_ms: events }))
