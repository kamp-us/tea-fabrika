/**
 * The bench of the ledger candidate and the construction study on this kernel: short notes saved one after another through the
 * front door, on the same SQLite ledger with the same settings. Run from `lab/`:
 *
 *   node candidates/joined/bench/measure.ts <plain|undo> <saves> [OFF|FULL]
 */
import { mkdtempSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { Array, Effect, Exit, Layer, ManagedRuntime, Schema, Scope, Stream } from "effect"

import { Process, Program, State } from "../kalfa/index.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"
import { Note } from "../programs/Notes.ts"
import * as Disk from "../test/disk.ts"

const Kept = { schema: Schema.Array(Note), defaultValue: () => [] }
/** Notes without a library, and with Sequence and an Undo of 20 steps, as the other benches have them. */
const views = { count: Schema.Int }
const Bare = Program.make("notes", { inputs: { save: { text: Schema.NonEmptyString } }, events: { saved: { note: Note } }, views })
const WithUndo = Program.make("notes", { inputs: { save: { text: Schema.NonEmptyString }, ...Undo.inputs }, events: { saved: { note: Note }, ...Undo.events }, views })
const plain = Bare.toLayer(Effect.gen(function*() {
  const notes = yield* State.make("notes", Kept)
  yield* Bare.view("count", Effect.map(State.get(notes), (all) => all.length))
  return Bare.of({
    save: Effect.fnUntraced(function*({ text }) {
      const note = new Note({ id: (yield* State.get(notes)).length + 1, text, archived: false })
      yield* State.update(notes, Array.append(note))
      yield* Bare.emit("saved", { note })
    })
  })
}))
const undoable = WithUndo.toLayer(Effect.gen(function*() {
  const notes = yield* State.make("notes", Kept)
  const ids = yield* Sequence.make("note-ids")
  const undo = yield* Undo.make({ depth: 20 })
  yield* WithUndo.view("count", Effect.map(State.get(notes), (all) => all.length))
  return WithUndo.of({
    save: Effect.fnUntraced(function*({ text }) {
      const note = new Note({ id: yield* ids.next, text, archived: false })
      yield* State.update(notes, Array.append(note))
      yield* WithUndo.emit("saved", { note })
    }),
    ...undo
  })
}))

const [mode, count, synchronous] = [process.argv[2] ?? "plain", Number(process.argv[3] ?? 100), process.argv[4] ?? "OFF"]
const dir = mkdtempSync(join(tmpdir(), "joined-measure-"))
const file = join(dir, "ledger.db")
const ms = (from: number) => Math.round((performance.now() - from) * 10) / 10
const start = async () => {
  const disk = Disk.open(file, { synchronous: synchronous as "OFF" })
  const runtime = ManagedRuntime.make(Layer.provideMerge(mode === "undo" ? undoable : plain, disk.layer))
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
const held = await again.run(again.p.view("count"))
if (held !== count) throw new Error(`${held} after opening again`)
await again.stop()
rmSync(dir, { recursive: true, force: true })
console.log(JSON.stringify({ mode, saves: count, synchronous, file_mb: size / 1e6, all_saves_ms: saves, step_ms: Math.round(last * 100) / 100, open_again_ms: again.opened, read_events_ms: events }))
