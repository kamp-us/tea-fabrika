// Test only: the whole lab app on one folder. `db.sqlite` is the storage, `changes.json` is what the fake host
// answers, `host.log` gets one line per host call (so calls can be counted across process deaths).
import { Effect, Layer } from "effect"
import * as fs from "node:fs"
import { join } from "node:path"
import { connect, engine, Store } from "../kernel.ts"
import { Brief, BriefLive } from "../programs/brief.ts"
import { NotesULive } from "../programs/notes-undo.ts"
import { Notes, NotesLive } from "../programs/notes.ts"
import { Host, Watch, WatchLive } from "../programs/watch.ts"
import { crash } from "./crash.ts"

export const hostLayer = (dir: string) =>
  Layer.succeed(Host, {
    changedFiles: (folder) =>
      Effect.gen(function*() {
        fs.appendFileSync(join(dir, "host.log"), `${folder}\n`)
        crash("host-before")
        const delay = Number(process.env.HOST_DELAY ?? 0)
        if (delay > 0) yield* Effect.sleep(delay)
        const file = join(dir, "changes.json")
        const changes = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : []
        crash("host-after")
        return changes
      })
  })

/** Counts storage calls and can end the process at any one of them. */
const crashStore = Layer.effect(
  Store,
  Effect.gen(function*() {
    const inner = yield* Store
    return Store.of({
      get: (p, n) => Effect.suspend(() => (crash("store"), inner.get(p, n))),
      set: (p, n, v) => Effect.suspend(() => (crash("store"), inner.set(p, n, v))),
      remove: (p, n) => Effect.suspend(() => (crash("store"), inner.remove(p, n)))
    })
  })
)

// The two connections of the benchmark, as a person would write them.
export const connections = Layer.mergeAll(
  connect({ program: Notes, process: "n1", event: "found" }, { program: Brief, process: "b1", input: "heard" }),
  connect({ program: Watch, process: "w1", event: "changed" }, { program: Brief, process: "b1", input: "changed" })
)

export const programs = { notes: Notes, watch: Watch, brief: Brief }

export const app = (dir: string, options: { readonly without?: ReadonlyArray<string> } = {}) =>
  Layer.mergeAll(
    NotesLive,
    NotesULive,
    WatchLive,
    options.without?.includes("brief") ? Layer.empty : BriefLive,
    connections
  ).pipe(
    Layer.provide(crashStore),
    Layer.provide(hostLayer(dir)),
    Layer.provideMerge(engine(join(dir, "db.sqlite")))
  )
