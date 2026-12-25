/** A real old copy that is busy: many states, and small steps that touch one. Usage: node busy.ts <file> <members> <seconds>. */
import { Effect, Layer } from "effect"
import { pathToFileURL } from "node:url"
import { Process, Program, State } from "../../candidates/joined/kalfa/index.ts"
import * as Disk from "../../candidates/joined/test/disk.ts"
import { Schema } from "effect"

export const Many = Program.make("many", { inputs: { fill: { from: Schema.Int, to: Schema.Int }, touch: { n: Schema.Int } } })
export const ManyLayer = Many.toLayer(Effect.gen(function*() {
  const note = yield* State.family("note", { schema: Schema.Struct({ id: Schema.Int, text: Schema.String, tags: Schema.Array(Schema.String) }), defaultValue: () => ({ id: 0, text: "", tags: [] }) })
  const last = yield* State.make("last", { schema: Schema.Int, defaultValue: () => 0 })
  return Many.of({
    fill: ({ from, to }) => Effect.forEach(Array.from({ length: to - from }, (_, i) => from + i), (id) => State.set(note(String(id)), { id, text: `note ${id}`, tags: ["a", "b"] }), { discard: true }),
    touch: ({ n }) => State.set(last, n)
  })
}))
if (import.meta.url === pathToFileURL(process.argv[1]!).href) {
  const [file, members, seconds] = process.argv.slice(2) as [string, string, string]
  const disk = Disk.open(file, { busy: 5_000 })
  await Effect.runPromise(Effect.gen(function*() {
    const many = yield* Process.make(Many, { id: "p" })
    for (let from = 0; from < Number(members); from += 500) yield* many.send("fill", { from, to: Math.min(from + 500, Number(members)) })
    yield* Effect.forkScoped(Effect.tap(many.ended, (why) => Effect.sync(() => {
      process.stdout.write(`ended ${why._tag}\n`)
      process.exit(0)
    })))
    process.stdout.write("open\n")
    let n = 0
    for (const end = Date.now() + Number(seconds) * 1000; Date.now() < end;) yield* many.send("touch", { n: ++n })
    process.stdout.write(`steps ${n}\n`)
  }).pipe(Effect.scoped, Effect.catchCause((cause) => Effect.sync(() => process.stdout.write(`ended ${cause}\n`))), Effect.provide(Layer.provideMerge(ManyLayer, disk.layer))) as any)
  process.exit(0)
}
