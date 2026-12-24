// T2, T5 and the two saved-state laws, with real process deaths. Each life is its own Node process.
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { life, tmpDir } from "./harness.ts"

const save = ["send", "notes", "n1", "m1", "save", { text: "fix a.ts" }]
const find = ["send", "notes", "n1", "m2", "find", { text: "" }]
const settle = ["wait", 1500]

it("T2 crash at every storage call of `save`: after a restart the step is applied exactly once, the input is not lost", () => {
  // `save` makes 4 storage calls: read and write the sequence, read and write the notes. Point 5 is never reached.
  const whole = life(tmpDir(), [save, settle])
  for (const n of [1, 2, 3, 4]) {
    const dir = tmpDir()
    const first = life(dir, [save], { KILL: `store#${n}` })
    expect(first.status).toBe(9)
    const second = life(dir, [settle]) // nothing is sent again: the stored message must be found and run
    expect(second.stderr).toBe("")
    // Law 1: a stop at any point is the same run as no stop.
    expect(second.out!.state).toEqual(whole.out!.state)
    expect(second.out!.state["n1/notes"]).toHaveLength(1)
    expect(second.out!.state["n1/sequence/note-ids"]).toBe(1)
    // Asking again with the same message id gives the stored events and changes nothing.
    const third = life(dir, [save])
    expect(third.out!.results[0]).toEqual([{ event: "saved", payload: { id: 1 } }])
    expect(third.out!.state).toEqual(whole.out!.state)
  }
}, 120_000)

it("T2 crash around the delivery of an event: the receiver hears it exactly once", () => {
  for (const kill of ["store#1", "deliver-before#1", "deliver-after#1"]) {
    const dir = tmpDir()
    expect(life(dir, [save]).status).toBe(0)
    const first = life(dir, [find], { KILL: kill })
    expect(first.status).toBe(9)
    const second = life(dir, [settle])
    expect(second.stderr).toBe("")
    expect(second.out!.state["b1/heard-count"], kill).toBe(1)
    expect(second.out!.state["b1/known"], kill).toHaveLength(1)
    // And once more with the same message: still one.
    const third = life(dir, [find, ["wait", 500]])
    expect(third.out!.results[0]![0]!.event).toBe("found")
    expect(third.out!.state["b1/heard-count"], kill).toBe(1)
  }
}, 120_000)

it("T5 Watch dies while the host scans: the host is asked again, and only one answer is ever recorded", () => {
  const dir = tmpDir()
  writeFileSync(join(dir, "changes.json"), JSON.stringify([{ path: "a.ts", change: "modified" }]))
  const scan = ["send", "watch", "w1", "s1", "scan", { folder: "src" }]
  // Death during the call: the host was asked, its answer never reached storage.
  expect(life(dir, [scan], { KILL: "host-before#1" }).status).toBe(9)
  const second = life(dir, [settle])
  expect(second.out!.hostCalls).toBe(2) // asked again: a host call is at least once
  // Now it is recorded. The same message again reads the stored answer and does not ask the host.
  writeFileSync(join(dir, "changes.json"), JSON.stringify([]))
  const third = life(dir, [scan])
  expect(third.out!.hostCalls).toBe(2)
  expect(third.out!.results[0]).toEqual([
    { event: "scanned", payload: { changes: [{ path: "a.ts", change: "modified" }] } }
  ])
}, 60_000)

it("T5 Watch dies right after the host answered, before the answer is stored: asked again too", () => {
  const dir = tmpDir()
  const scan = ["send", "watch", "w1", "s1", "scan", { folder: "src" }]
  expect(life(dir, [scan], { KILL: "host-after#1" }).status).toBe(9)
  expect(life(dir, [settle]).out!.hostCalls).toBe(2)
}, 60_000)

it("T9 undo after a restart, and undo is one atomic step under a crash at each of its storage calls", () => {
  const u = (id: string, input: string, body: unknown = {}) => ["send", "notes-undo", "u1", id, input, body]
  const whole = life(tmpDir(), [u("m1", "save", { text: "one" }), u("m2", "save", { text: "two" }), u("m3", "undo")])
  expect(whole.out!.state["u1/notes"]).toHaveLength(1)
  for (const n of [1, 2, 3]) {
    const dir = tmpDir()
    expect(life(dir, [u("m1", "save", { text: "one" }), u("m2", "save", { text: "two" })]).status).toBe(0)
    expect(life(dir, [u("m3", "undo")], { KILL: `store#${n}` }).status, `store#${n}`).toBe(9)
    const after = life(dir, [settle])
    expect(after.out!.state, `store#${n}`).toEqual(whole.out!.state)
    // A new life can redo: the journal is state like any other.
    const redo = life(dir, [u("m4", "redo")])
    expect(redo.out!.results[0]![0]!.event).toBe("redone")
    expect(redo.out!.state["u1/notes"]).toHaveLength(2)
  }
}, 120_000)
