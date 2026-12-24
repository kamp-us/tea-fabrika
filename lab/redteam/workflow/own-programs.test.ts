// The builder's OWN Notes, Watch and Brief (not the port) behind the same driver. Text is filled in from the input,
// because `saved` and `found` do not carry it. The two tests with "parts from" pin the first seed where the program's
// choice differs from the reference.
import { Effect, Layer } from "effect"
import { expect, it, vi } from "vitest"
import { draw, type Op } from "../../conformance/model.ts"
import { run } from "../../conformance/run.ts"
import { connect } from "../../contenders/workflow/kernel.ts"
import { Brief, BriefLive } from "../../contenders/workflow/programs/brief.ts"
import { NotesU, NotesULive } from "../../contenders/workflow/programs/notes-undo.ts"
import { make, type World } from "./adapter.ts"

vi.setConfig({ testTimeout: 300_000 })
const slim = (notes: Array<any>) => notes.map(({ id, text }) => ({ id, text }))
const own: World = {
  programs: Layer.mergeAll(
    NotesULive,
    BriefLive,
    connect({ program: NotesU, process: "notes-a", event: "found" }, { program: Brief, process: "brief", input: "heard" })
  ) as any,
  send: (process, { data, id, tag }) => ((process === "brief" ? Brief : NotesU) as any).send(process, id, tag, data) as Effect.Effect<unknown>,
  canonical: (_, { event, payload }, input) => {
    if (event === "saved") return { tag: event, data: { ...payload, text: input.body.text } }
    if (event === "found") return { tag: event, data: { text: input.body.text, notes: slim(payload.notes) } }
    if (event === "matched") return { tag: event, data: { ...payload, notes: slim(payload.notes) } }
    return ["archived", "missing", "unmatched", "repeated"].includes(event) ? { tag: event, data: payload } : undefined
  }
}
const all = { undo: true, watch: false, brief: false }

it("Notes with undo, as built, says what the reference says for 25 seeds, with a kill after every operation", async () => {
  const parted: Array<string> = []
  for (let seed = 1; seed <= 25; seed++) {
    const ops = draw(seed, 40, all)
    const out = await run(make("own", own, { ...all, killAtStorageCall: true }), ops, { killAfter: new Set(ops.keys()) })
    if (!out.ok) parted.push(`seed ${seed}: ${out.parted}`)
  }
  expect(parted).toEqual([])
})

const brief = make("own-brief", own, { undo: false, watch: false, brief: true, killAtStorageCall: true })
it("Brief as built takes any `found` for the full list, so a search makes it forget notes (a program bug, parts from the reference)", async () => {
  const ops: Array<Op> = [
    { on: "notes-a", tag: "save", text: "fix src/a.ts" },
    { on: "notes-a", tag: "find", text: "" },
    { on: "notes-a", tag: "find", text: "zzz" },
    { on: "brief", tag: "changed", path: "src/a.ts", change: "c1" }
  ]
  expect((await run(brief, ops)).parted).toMatch(/wanted .*"matched".*got .*"unmatched"/)
})
it("Brief as built remembers every change it ever told, so a change that comes back is `repeated` (a choice, parts from the reference)", async () => {
  const at = (change: string): Op => ({ on: "brief", tag: "changed", path: "src/a.ts", change })
  expect((await run(brief, [at("c1"), at("c2"), at("c1")])).parted).toMatch(/wanted .*"unmatched".*got .*"repeated"/)
})
