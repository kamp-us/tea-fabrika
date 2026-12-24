// One whole place in its own Node process: node copy.ts <file> <how many> [save|scan]. Sends them all at once, then ends.
import { Effect, Exit, Layer } from "effect"
import { appendFileSync } from "node:fs"
import { engine } from "../../contenders/workflow/kernel.ts"
import { Notes, NotesLive } from "../../contenders/workflow/programs/notes.ts"
import { Host, Watch, WatchLive } from "../../contenders/workflow/programs/watch.ts"
const [file, many, what = "save"] = process.argv.slice(2) as [string, string, string?]
const host = Layer.succeed(Host, {
  changedFiles: (folder) =>
    Effect.suspend(() => {
      appendFileSync(`${file}.host`, `${folder} ${process.pid}\n`)
      return Effect.as(Effect.sleep(2000), [{ path: "a.ts", change: "modified" }])
    })
})
const send = (i: number): Effect.Effect<unknown, unknown, any> =>
  what === "save"
    ? Notes.send("n", `m${i}`, "save", { text: `note ${i}` })
    : Watch.send("w", `m${i}`, "scan", { folder: `f${i}` })
const main = Effect.gen(function*() {
  console.log("up")
  const all = yield* Effect.forEach(Array.from({ length: Number(many) }, (_, i) => i), (i) =>
    Effect.exit(send(i).pipe(Effect.timeout(15_000))), { concurrency: "unbounded" })
  const bad = all.filter(Exit.isFailure)
  yield* Effect.sleep(500)
  console.log(`${all.length - bad.length} answered, ${bad.length} failed ${bad[0] ? JSON.stringify(bad[0]).slice(0, 400) : ""}`)
}).pipe(Effect.provide(Layer.mergeAll(NotesLive, WatchLive.pipe(Layer.provide(host))).pipe(Layer.provideMerge(engine(file))))) as Effect.Effect<void>
Effect.runPromise(main).then(() => process.exit(0), (e) => {
  console.log("crashed", String(e).slice(0, 300))
  process.exit(1)
})
