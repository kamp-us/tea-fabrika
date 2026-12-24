/**
 * The rival to the bridge: keep `@demlik/tea`, and take the states out of its model. The engine still writes the
 * message, the work it owes, the answer and the confirmation. A step's answer holds small changes, and the states are
 * folded beside the engine from those answers.
 *
 * It measures and does no more: there are no snapshots of the states, so opening again reads the whole log, and only a
 * clean end is checked. Run from `lab/`: node candidates/ledger/bench/tea-light.ts <saves>
 */
import { mkdtempSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { Cmd, Machine, run } from "@demlik/tea/effect"
import { eventSourcedStore, type FencedJournal } from "@demlik/tea/persistence"
import { EntryId, Ledger, Revision } from "@kalfa/ledger"
import { Context, Effect, Exit, Layer, Option, Schema, Scope } from "effect"

import * as Patch from "../kalfa/Patch.ts"
import * as Disk from "../test/disk.ts"

const Input = Schema.TaggedStruct("input", { id: Schema.String, text: Schema.String, inbox: Schema.Int })
const Wrote = Schema.Struct({ patch: Patch.Patch, event: Schema.Json })
const Step = Cmd.make("step", { input: Schema.Struct({ id: Schema.String, text: Schema.String }), ok: Wrote, err: [] })
const Model = Schema.Struct({ inbox: Schema.Int })
const machine = Machine.make({
  model: Model,
  msg: Input,
  cmds: [Step],
  init: (loaded: any) => [loaded ?? { inbox: 0 }, []],
  update: {
    input: (_: any, m: any) => [{ inbox: m.inbox }, [Step({ id: m.id, text: m.text })]],
    step_ok: (model: any) => [model, []],
    step_err: (model: any) => [model, []]
  }
} as never) as any
const reader = (schema: Schema.Top) => ({
  safeParse: (raw: unknown) => (Schema.is(schema as any)(raw) ? { success: true, data: raw } : { success: false })
})
const work = Schema.TaggedStruct("step", { id: Schema.String, text: Schema.String })
const readers = {
  state: reader(Model),
  message: reader(Schema.Union([Input, Schema.TaggedStruct("step_ok", { at: Schema.Finite, cmd: work, value: Wrote })])),
  command: reader(work)
}

const count = Number(process.argv[2] ?? 100)
const dir = mkdtempSync(join(tmpdir(), "tea-light-"))
const file = join(dir, "ledger.db")
const ms = (from: number) => Math.round((performance.now() - from) * 10) / 10

const open = async () => {
  const disk = Disk.open(file)
  const scope = Effect.runSync(Scope.make())
  const ledger = Context.get(await Effect.runPromise(Layer.buildWithScope(disk.layer, scope)), Ledger)
  let writes = 0
  const read = (after: number) =>
    Effect.runPromise(ledger.transaction((tx) => {
      const found: Array<{ seq: number; record: string }> = []
      for (let at = Option.some(Revision.make(Math.min(after, tx.head("journal/p").revision))); Option.isSome(at);) {
        const page = tx.read("journal/p", at.value)
        for (const entry of page.entries) found.push({ seq: entry.revision, record: JSON.stringify(entry.body) })
        at = page.next
      }
      return { _tag: "read" as const, head: tx.head("journal/p").revision as number, entries: found }
    }))
  const journal: FencedJournal = {
    fenced: true,
    read: async (stream, after) => (stream.includes("checkpoint") ? { _tag: "read", head: 0, entries: [] } : read(after)),
    append: () => Promise.reject(new Error("only fenced")),
    appendFenced: async (_, records, expected) => {
      const [record] = records
      writes++
      const placed = await Effect.runPromise(
        ledger.append("journal/p", EntryId.make(crypto.randomUUID()), { type: "record", body: JSON.parse(record) }, { expectedRevision: Revision.make(expected) })
      )
      return { _tag: "appended", head: placed.revision, entries: [{ seq: placed.revision, record }] }
    },
    close: async () => undefined
  } as FencedJournal
  let states: any = []
  let folded = 0
  const from = performance.now()
  for (const { record } of (await read(0)).entries) {
    const { msg } = JSON.parse(record).record
    if (msg?._tag === "step_ok") (states = Patch.apply(msg.value.patch, states), folded++)
  }
  const booted = await Effect.runPromise(Scope.provide(
    Effect.gen(function*() {
      const running = yield* run(machine, {
        store: eventSourcedStore(journal, { ...readers, key: "journal/p", fenced: true } as never),
        ctx: {},
        onError: (error: unknown) => console.error("the engine reported", error),
        interpret: {
          step: ({ text }: { text: string }) =>
            Effect.sync(() => {
              const note = { id: states.length + 1, text, archived: false }
              const next = [...states, note]
              const patch = Patch.between(states, next)!
              states = next
              return { patch, event: { note } }
            })
        }
      } as never) as Effect.Effect<any, any, any>
      return yield* running.ready
    }),
    scope
  ) as Effect.Effect<any, any>)
  return {
    opened: ms(from),
    folded,
    states: () => states,
    writes: () => writes,
    save: async (i: number) => {
      const text = `a note of a usual length, number ${i}`
      const placed = await Effect.runPromise(ledger.append("inbox/p", EntryId.make(`s${i}`), { type: "save", body: { text } }))
      await Effect.runPromise(Effect.andThen(booted.dispatch({ _tag: "input", id: `s${i}`, text, inbox: placed.revision }), booted.idle()) as Effect.Effect<any, any>)
    },
    stop: () => Effect.runPromise(Scope.close(scope, Exit.void)).then(() => disk.kill())
  }
}
const first = await open()
const begun = performance.now()
for (let i = 0; i < count; i++) await first.save(i)
const saves = ms(begun)
const writes = first.writes()
await first.stop()
const size = statSync(file).size
const again = await open()
if (again.states().length !== count || again.folded !== count) throw new Error(`${again.states().length} notes from ${again.folded} steps`)
await again.stop()
rmSync(dir, { recursive: true, force: true })
console.log(JSON.stringify({ mode: "tea-light", saves: count, file_mb: size / 1e6, all_saves_ms: saves, journal_writes_per_step: Math.round((writes / count) * 100) / 100, open_again_ms: again.opened }))
process.exit(0)
