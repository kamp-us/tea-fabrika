// Probe: what a message for a program that is not loaded does to the runner.  node probes/02-receiver-down.ts <db file>
import { Effect, Layer } from "effect"
import { connect, engine } from "../kernel.ts"
import { Brief } from "../programs/brief.ts"
import { Notes, NotesLive } from "../programs/notes.ts"
const app = Layer.mergeAll(NotesLive, connect({ program: Notes, process: "n1", event: "found" }, { program: Brief, process: "b1", input: "heard" }))
  .pipe(Layer.provideMerge(engine(process.argv[2]!)))
const t0 = Date.now()
const log = (s: string) => Effect.sync(() => console.log(Date.now() - t0, s))
Effect.runPromise(Effect.gen(function*() {
  yield* log("start")
  const exit = yield* Effect.exit(Brief.workflow.execute({ process: "b1", id: "x", input: "heard", body: { notes: [] } }, { discard: true }).pipe(Effect.timeout(2000)))
  yield* log("direct execute discard: " + JSON.stringify(exit).slice(0, 300))
  for (const [id, input, body] of [["m1", "save", { text: "a" }], ["m2", "find", { text: "" }], ["m3", "save", { text: "b" }], ["m4", "find", { text: "" }], ["m2", "find", { text: "" }]] as const) {
    const exit = yield* Effect.exit((Notes.send("n1", id, input, body as never) as Effect.Effect<unknown>).pipe(Effect.timeout(2500)))
    yield* log(`${id} ${input}: ` + JSON.stringify(exit).slice(0, 120))
  }
}).pipe(Effect.provide(app))).then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
