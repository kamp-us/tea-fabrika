// Test only, run in a child process so that a kill is a real kill:  node driver.ts <dir> '<ops as JSON>'
//   ["send", program, process, id, input, body]   send and wait for the events
//   ["post", program, process, id, input, body]   send and do not wait
//   ["wait", millis]
// Prints one JSON line: the events each send returned, every state row, and the host call count.
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import * as fs from "node:fs"
import { join } from "node:path"
import { Connections } from "../kernel.ts"
import { NotesU } from "../programs/notes-undo.ts"
import { app, programs } from "./app.ts"
import { crash } from "./crash.ts"

const [dir, opsJson, without] = process.argv.slice(2) as [string, string, string | undefined]
const ops = JSON.parse(opsJson) as Array<Array<any>>
const all: Record<string, any> = { ...programs, "notes-undo": NotesU }

const main = Effect.gen(function*() {
  const connections = yield* Connections
  for (const route of connections.routes) {
    const deliver = route.deliver
    ;(route as any).deliver = (payload: unknown, id: string) =>
      Effect.suspend(() => {
        crash("deliver-before")
        return Effect.tap(deliver(payload, id), () => Effect.sync(() => crash("deliver-after")))
      })
  }
  const results: Array<unknown> = []
  for (const [op, ...args] of ops) {
    if (op === "wait") yield* Effect.sleep(args[0])
    else {
      const [name, process, id, input, body] = args
      const out = yield* (all[name][op](process, id, input, body) as Effect.Effect<unknown>)
      if (op === "send") results.push(out)
    }
  }
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{ process: string; name: string; value: string }>`SELECT process, name, value FROM kalfa_state`
  const state: Record<string, unknown> = {}
  for (const row of rows) state[`${row.process}/${row.name}`] = JSON.parse(row.value)
  const log = join(dir, "host.log")
  const hostCalls = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0
  console.log(JSON.stringify({ results, state, hostCalls }))
})

Effect.runPromise(main.pipe(Effect.provide(app(dir, { without: without ? without.split(",") : [] })))).then(
  () => process.exit(0),
  (error) => {
    console.error(error)
    process.exit(1)
  }
)
