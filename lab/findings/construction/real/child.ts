/** One real copy of Notes on a file. Usage: node child.ts <file> <who> <first> <count>. Prints each save it was told is done. */
import { Effect, Exit, Layer } from "effect"

import { Process } from "../kalfa/index.ts"
import { Notes, NotesLayer } from "../programs/Notes.ts"
import * as Disk from "../../../candidates/ledger/test/disk.ts"

const [file, who, first, count] = process.argv.slice(2) as [string, string, string, string]
const disk = Disk.open(file, { busy: 5_000 })
await Effect.runPromise(
  Effect.gen(function*() {
    const notes = yield* Process.make(Notes, { id: "p", settings: { recheck: "10 millis", snapshot: 4_000 } })
    yield* Effect.forkScoped(Effect.tap(notes.ended, (why) => Effect.sync(() => process.stdout.write(`${why._tag}\n`))))
    process.stdout.write("open\n")
    for (let i = Number(first); i < Number(first) + Number(count); i++) {
      const exit = yield* Effect.exit(notes.send("save", { text: `${who}-${i}` }, { id: `${who}-${i}` }))
      process.stdout.write(Exit.isSuccess(exit) ? `done ${who}-${i}\n` : `refused ${who}-${i} ${exit.cause}\n`)
      if (Exit.isFailure(exit)) return
    }
  }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(NotesLayer, disk.layer)))
)
process.exit(0)
