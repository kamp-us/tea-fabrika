// The three programs again, on the builder's kernel and libraries, with the choices the shared suite assumes:
// events carry the text, Brief keeps only a full list, Brief compares with the LAST thing it said of a path, and
// Watch has `poll`, one round of "every so often" without the sleep. Everything durable is the builder's.
import { Context, Effect, Layer, Schema } from "effect"
import { Activity } from "effect/workflow"
import { connect, program, state, step, view } from "../../contenders/workflow/kernel.ts"
import * as Sequence from "../../contenders/workflow/lib/sequence.ts"
import * as UndoLib from "../../contenders/workflow/lib/undo.ts"

const Note = Schema.Struct({ id: Schema.Number, text: Schema.String, archived: Schema.Boolean })
const Told = Schema.Struct({ id: Schema.Number, text: Schema.String })
const Change = Schema.Struct({ path: Schema.String, change: Schema.String })
const none = Schema.Struct({})
const List = Schema.Struct({ text: Schema.String, notes: Schema.Array(Told) })

const notes = state("notes", Schema.Array(Note), () => [])
const ids = Sequence.make("note-ids")

export const Notes = program("notes", {
  inputs: {
    save: Schema.Struct({ text: Schema.String }),
    find: Schema.Struct({ text: Schema.String }),
    archive: Schema.Struct({ id: Schema.Number }),
    undo: none,
    redo: none
  },
  events: { saved: Told, found: List, archived: Schema.Struct({ id: Schema.Number }), missing: Schema.Struct({ id: Schema.Number }) }
})
const NotesLive = Notes.toLayer({
  save: ({ text }) =>
    step("save", Effect.gen(function*() {
      const id = yield* ids.next
      yield* notes.update((all) => [...all, { id, text, archived: false }])
      yield* Notes.say("saved", { id, text })
    })),
  find: ({ text }) =>
    view("find", Effect.gen(function*() {
      const held = (yield* notes.get).filter((n) => !n.archived && n.text.includes(text))
      yield* Notes.say("found", { text, notes: held.map(({ id, text }) => ({ id, text })) })
    })),
  archive: ({ id }) =>
    step("archive", Effect.gen(function*() {
      const all = yield* notes.get
      if (!all.some((n) => n.id === id && !n.archived)) return yield* Notes.say("missing", { id })
      yield* notes.set(all.map((n) => n.id === id ? { ...n, archived: true } : n))
      yield* Notes.say("archived", { id })
    })),
  undo: () => step("undo", Effect.asVoid(Effect.flatMap(UndoLib.Undo, (u) => u.undo))),
  redo: () => step("redo", Effect.asVoid(Effect.flatMap(UndoLib.Undo, (u) => u.redo)))
}).pipe(Layer.provide(UndoLib.layer({ skip: (name) => name === ids.name })))

export class Host extends Context.Service<Host, {
  readonly changes: (folder: string) => Effect.Effect<ReadonlyArray<typeof Change.Type>>
}>()("redteam/Host") {}
const ask = Activity.make({
  name: "host.changes",
  success: Schema.Array(Change),
  execute: Effect.flatMap(Host, (host) => host.changes("repo"))
})
const watchTold = state("watch/told", Schema.Record(Schema.String, Schema.String), (): Record<string, string> => ({}))
export const Watch = program("watch", {
  inputs: { scan: none, poll: none },
  events: { scanned: Schema.Struct({ changes: Schema.Array(Change) }), changed: Change }
})
const WatchLive = Watch.toLayer({
  scan: () => Effect.flatMap(ask, (changes) => view("scanned", Watch.say("scanned", { changes }))),
  poll: () =>
    Effect.flatMap(ask, (changes) =>
      step("tell", Effect.gen(function*() {
        const before = yield* watchTold.get
        const fresh = changes.filter((c) => before[c.path] !== c.change)
        for (const c of fresh) yield* Watch.say("changed", c)
        if (fresh.length > 0) yield* watchTold.set({ ...before, ...Object.fromEntries(fresh.map((c) => [c.path, c.change])) })
      })))
})

const known = state("brief/known", Schema.Array(Told), () => [])
const Last = Schema.Record(Schema.String, Schema.String)
const last = state("brief/last", Last, (): Record<string, string> => ({}))
export const Brief = program("brief", {
  inputs: { heard: List, changed: Change },
  events: {
    matched: Schema.Struct({ path: Schema.String, notes: Schema.Array(Told) }),
    unmatched: Schema.Struct({ path: Schema.String }),
    repeated: Schema.Struct({ path: Schema.String })
  }
})
const BriefLive = Brief.toLayer({
  heard: ({ notes, text }) => step("heard", text === "" ? known.set(notes) : Effect.void),
  changed: ({ change, path }) =>
    step("changed", Effect.gen(function*() {
      const about = (yield* known.get).filter((n) => n.text.includes(path))
      const now = JSON.stringify([change, about.map((n) => n.id)])
      const before = (yield* last.get)[path]
      yield* last.update((all) => ({ ...all, [path]: now }))
      if (before === now) return yield* Brief.say("repeated", { path })
      yield* about.length > 0 ? Brief.say("matched", { path, notes: about }) : Brief.say("unmatched", { path })
    }))
})

export const programs = Layer.mergeAll(
  NotesLive,
  WatchLive,
  BriefLive,
  connect({ program: Notes, process: "notes-a", event: "found" }, { program: Brief, process: "brief", input: "heard" }),
  connect({ program: Watch, process: "watch", event: "changed" }, { program: Brief, process: "brief", input: "changed" })
)
export const byProcess: Record<string, { readonly send: (p: string, id: string, i: any, b: any) => Effect.Effect<any, any, any> }> = {
  "notes-a": Notes,
  "notes-b": Notes,
  watch: Watch,
  brief: Brief
}
