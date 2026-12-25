/**
 * How many bytes are state and how many are events, for the walkthrough's Notes with its `kept` event (every active note, after
 * each save) and without it. The same saves, the same ids, the same listeners.
 *
 *   node candidates/ledger/bench/bytes.ts <bridge|folder> <plain|kept> <saves> [listen]     from `lab/`
 *
 * SNAPSHOT=<characters> sets how much the bridge's steps may weigh before it takes a snapshot.
 * `folder` is one that `a1.mjs` made: today's product, unchanged or with route A1.
 *
 * `listen`: one listener is connected before the first save, and one after half of them. The new one starts live. Today's
 * connections live in `@kalfa/os`, so for today this bench carries the events itself, by the product's two rules: an event is
 * read from the sender's saved steps, and a delivery has one id for good.
 */
import { mkdtempSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { pathToFileURL } from "node:url"

const [engine, mode, countText, listenText] = process.argv.slice(2)
const count = Number(countText)
const snapshot = Number(process.env.SNAPSHOT ?? 65_536)
const listen = listenText === "listen"
const kept = mode === "kept"
const heard = kept ? "kept" : "saved"
const dir = mkdtempSync(join(tmpdir(), "bytes-"))
const file = join(dir, "ledger.db")
const textOf = (i: number) => `a note of a usual length, number ${i}`

interface World {
  /** Saves one note and says what its caller hears. */
  readonly save: (i: number) => Promise<ReadonlyArray<string>>
  readonly connect: (to: string) => Promise<void>
  /** How many times a listener heard, and how many notes were in the first and last word it got. */
  readonly heard: (name: string) => Promise<{ times: number; first: number; last: number }>
  readonly notes: () => Promise<number>
  readonly stop: () => Promise<void>
}

const today = async (): Promise<World> => {
  const home = resolve(engine!, "today")
  const load = (path: string) => import(pathToFileURL(join(home, path)).href)
  const [App, Disk, { make }] = [await load("host/app.ts"), await load("host/disk.ts"), await load("bytes/programs.ts")]
  const { hear, notes } = make(kept)
  const [n, h] = [App.load(notes), App.load(hear)]
  const app = await App.open(Disk.open(file), {
    programs: [n, h],
    start: [{ name: "notes", program: n }, ...(listen ? ["early", "late"].map((name) => ({ name, program: h })) : [])]
  })
  const lines: Array<{ to: string; at: number }> = []
  const carry = async () => {
    const said = await app.events("notes")
    for (const line of lines) {
      for (const event of said.slice(line.at)) {
        if (event.name === heard) await app.send(line.to, `connection:notes:${event.key}`, { _tag: "heard", data: event.data })
        line.at++
      }
    }
  }
  let told = 0
  return {
    save: async (i) => {
      const end = await app.send("notes", `s${i}`, { _tag: "save", data: { text: textOf(i) } })
      const said = await app.events("notes")
      const mine = said.slice(told).map((event: any) => event.name)
      told = said.length
      await carry()
      return [end, ...mine]
    },
    connect: async (to) => void lines.push({ to, at: (await app.events("notes")).length }),
    heard: async (name) => {
      await app.send(name, `ask-${name}`, { _tag: "tell", data: {} })
      return (await app.events(name)).at(-1).data
    },
    notes: async () => {
      await app.send("notes", "ask", { _tag: "find", data: { text: "" } })
      return (await app.events("notes")).findLast((event: any) => event.name === "found").data.notes.length
    },
    stop: () => app.kill()
  }
}

const bridge = async (): Promise<World> => {
  const { Effect, Exit, Layer, ManagedRuntime, Schema, Scope } = await import("effect")
  const { Connection, Process, Program, State } = await import("../kalfa/index.ts")
  const Disk = await import("../test/disk.ts")
  const Note = Schema.Struct({ id: Schema.Int, text: Schema.NonEmptyString, archived: Schema.Boolean })
  const Payload = kept ? Schema.Struct({ notes: Schema.Array(Note) }) : Note
  const Notes = Program.make("notes", { inputs: { save: { text: Schema.NonEmptyString } }, events: { saved: Note, kept: Schema.Struct({ notes: Schema.Array(Note) }) } })
  const Hear = Program.make("hear", { inputs: { heard: Payload as any } })
  const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })
  const ear = State.make("ear", { schema: Schema.Struct({ times: Schema.Int, first: Schema.Int, last: Schema.Int }), defaultValue: () => ({ times: 0, first: 0, last: 0 }) })
  const layer = Layer.mergeAll(
    Notes.toLayer({
      save: Effect.fnUntraced(function*({ text }) {
        const before = yield* State.get(notes)
        const note = { id: before.length + 1, text, archived: false }
        yield* State.set(notes, [...before, note])
        yield* Notes.emit("saved", note)
        if (kept) yield* Notes.emit("kept", { notes: (yield* State.get(notes)).filter((note) => !note.archived) })
      })
    }),
    Hear.toLayer({
      heard: (word: any) => {
        const size = kept ? word.notes.length : word.id
        return State.update(ear, ({ first, times }) => ({ times: times + 1, first: first || size, last: size }))
      }
    } as any)
  )
  const disk = Disk.open(file)
  const runtime = ManagedRuntime.make(Layer.provideMerge(layer as any, disk.layer) as any)
  const scope = Effect.runSync(Scope.make())
  const made = await runtime.runPromise(Scope.provide(Effect.gen(function*() {
    const from = yield* Process.make(Notes, { id: "notes", settings: { snapshot } })
    if (!listen) return { from, ears: {} as Record<string, any> }
    return { from, ears: { early: yield* Process.make(Hear, { id: "early" }), late: yield* Process.make(Hear, { id: "late" }) } as Record<string, any> }
  }), scope))
  const times = (name: string) => runtime.runPromise(made.ears[name].query(State.get(ear)) as any) as Promise<any>
  let saved = 0
  const since: Record<string, number> = {}
  return {
    save: async (i) => {
      const said = await runtime.runPromise(made.from.send("save", { text: textOf(i) }, { id: `s${i}` }))
      saved++
      for (const [name, at] of Object.entries(since)) while ((await times(name)).times < saved - at) await new Promise((done) => setTimeout(done, 1))
      return ["done", ...said.map((event: any) => event._tag)]
    },
    connect: async (to) => {
      since[to] = saved
      await runtime.runPromise(Scope.provide(Connection.make({ from: made.from, event: heard, to: made.ears[to], input: "heard" } as any) as any, scope))
    },
    heard: times,
    notes: async () => (await runtime.runPromise(made.from.query(State.get(notes)))).length,
    stop: () => Effect.runPromise(Scope.close(scope, Exit.void)).then(() => disk.kill())
  }
}

const world = await (engine === "bridge" ? bridge() : today())
if (listen) await world.connect("early")
let caller: ReadonlyArray<string> = []
for (let i = 0; i < count; i++) {
  if (listen && i === count / 2) await world.connect("late")
  caller = await world.save(i)
}
const size = statSync(file).size

/** Sorts what the entries hold. A piece of JSON counts where its nearest named key says. */
const sort = () => {
  const sums = new Map<string, { state: number; events: number; rest: number }>()
  const db = new DatabaseSync(file, { readOnly: true })
  for (const row of db.prepare("SELECT stream, body FROM ledger_entries").iterate() as Iterable<any>) {
    const [kind, name] = row.stream.replace(/#.*/, "").split("/")
    const who = kind === "connections" ? "connections" : name
    const sum = sums.get(who) ?? { state: 0, events: 0, rest: 0 }
    sums.set(who, sum)
    const whole = Buffer.byteLength(row.body)
    let [state, events] = [kind === "snapshots" ? whole : 0, 0]
    const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))
    const walk = (value: any) => {
      if (typeof value !== "object" || value === null) return
      for (const [key, item] of Object.entries(value)) {
        if (["states", "writes", "changes"].includes(key)) state += bytes(item)
        else if (key === "events") events += bytes(item)
        else walk(item)
      }
    }
    if (kind === "journal" || kind === "steps") walk(JSON.parse(row.body))
    sum.state += state
    sum.events += events
    sum.rest += whole - state - events
  }
  db.close()
  return Object.fromEntries([...sums].filter(([, { state, events, rest }]) => state + events + rest > 1000)
    .map(([name, sum]) => [name, Object.fromEntries(Object.entries(sum).map(([key, value]) => [key, Math.round(value / 1e4) / 100]))]))
}
const mb = sort()
const listeners = listen ? { early: await world.heard("early"), late: await world.heard("late") } : undefined
const notes = await world.notes()
if (notes !== count) throw new Error(`${notes} notes after ${count} saves`)
console.log(JSON.stringify({ engine: engine!.split("/").at(-1), mode, saves: count, file_mb: Math.round(size / 1e4) / 100, mb, caller, listeners }))
await world.stop()
if (engine === "bridge") {
  const again = performance.now()
  const next = await bridge()
  console.log(`  opened again in ${Math.round(performance.now() - again)} ms, with building its layers`)
  await next.stop()
}
rmSync(dir, { recursive: true, force: true })
process.exit(0)
