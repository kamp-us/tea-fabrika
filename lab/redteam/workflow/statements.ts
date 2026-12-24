// How many SQL statements and transactions one input takes. node --no-warnings redteam/workflow/statements.ts (from lab/)
import { Effect } from "effect"
import { ported } from "./adapter.ts"
import { sleep, start, tmpFile } from "./kit.ts"
import { Host } from "./port.ts"
import { Layer } from "effect"
const host = Layer.succeed(Host, { changes: () => Effect.succeed([{ path: "a.ts", change: "c" }]) })
const l = await start(tmpFile(), ported.programs.pipe(Layer.provide(host)) as any, 60_000)
await sleep(300)
const ops: Array<[string, string, unknown]> = [["notes-a", "save", { text: "a.ts" }], ["notes-a", "find", { text: "" }], ["notes-a", "undo", {}], ["watch", "scan", {}], ["watch", "poll", {}]]
for (const [process, tag, data] of ops) {
  l.tap.log = []
  await l.run(ported.send(process, { id: tag, tag, data }))
  await sleep(300)
  console.log(tag, "statements", l.tap.log.length, "transactions", l.tap.log.filter((s) => s.startsWith("BEGIN")).length)
}
process.exit(0)
