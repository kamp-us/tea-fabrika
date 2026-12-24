// C4 goes only to storage call 4. One `save` here is 36 statements in 8 transactions, and a `poll` that Brief hears is
// far more. This cuts before EVERY statement, until a cut no longer lands inside the operation.
import { expect, it, vi } from "vitest"
import type { Op } from "../../conformance/model.ts"
import { run } from "../../conformance/run.ts"
import { make, ported } from "./adapter.ts"

vi.setConfig({ testTimeout: 300_000 })
const driver = make("workflow-cuts", ported, { undo: true, watch: true, brief: true, killAtStorageCall: true })
const before: Array<Op> = [
  { on: "notes-a", tag: "save", text: "fix src/a.ts" },
  { on: "notes-a", tag: "save", text: "read readme.md" }
]
const ops: Record<string, Op> = {
  save: { on: "notes-a", tag: "save", text: "split src/b.ts" },
  find: { on: "notes-a", tag: "find", text: "" },
  archive: { on: "notes-a", tag: "archive", note: 0 },
  undo: { on: "notes-a", tag: "undo" },
  scan: { on: "watch", tag: "scan", host: [{ path: "src/a.ts", change: "c1" }] },
  poll: { on: "watch", tag: "poll", host: [{ path: "src/a.ts", change: "c1" }] }
}
const last: Op = { on: "notes-a", tag: "find", text: "" }

for (const [name, op] of Object.entries(ops)) {
  it.concurrent(`${name}: a cut before each of its first 90 statements, then the same input again, is the same run`, async () => {
    const parted: Array<string> = []
    for (let n = 1; n <= 90; n++) {
      const out = await run(driver, [...before, op, last], { killInside: new Map([[2, n]]) })
      if (!out.ok) parted.push(`cut ${n}: ${out.parted}`)
    }
    expect(parted).toEqual([])
  })
}
