/** Does opening and closing a process many times in one host slow it down? `node --no-warnings --expose-gc measure/reopen.ts <owned|upstream>` */
import { Effect } from "effect"
import { Journal, Outside, Process } from "../../../candidates/component/kalfa/index.ts"
import { Message, Notes } from "../../../candidates/component/programs/Notes.ts"

const which = process.argv[2] as "owned" | "upstream"
const store: Journal.MemoryStore = new Map()
for (let round = 0; round < 5; round++) {
  const from = performance.now()
  for (let n = 0; n < 1000; n++)
    await Effect.runPromise(Effect.scoped(Effect.flatMap(Process.make(Notes, { id: `n${n}`, outside: Outside[which] }), (p) => p.send(Message.find({ text: "" })))).pipe(Effect.provide(Journal.layerMemory(store))))
  globalThis.gc?.()
  console.log(`${which}: 1,000 lives in ${(performance.now() - from).toFixed(0)} ms, heap ${(process.memoryUsage().heapUsed / 1048576).toFixed(0)} MiB, handles ${process.getActiveResourcesInfo().length}`)
}
