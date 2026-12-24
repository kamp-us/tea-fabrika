import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect } from "vitest"
import { engine } from "../kernel.ts"
import { Notes, NotesLive } from "../programs/notes.ts"

export const tmp = () => join(mkdtempSync(join(tmpdir(), "wf-")), "db.sqlite")
const app = (file: string) => NotesLive.pipe(Layer.provideMerge(engine(file)))

it.live("Notes: save, find, archive, missing", () =>
  Effect.gen(function*() {
    expect(Notes.heard(yield* Notes.send("n1", "m1", "save", { text: "buy tea" }), "saved")).toEqual([{ id: 1 }])
    expect(Notes.heard(yield* Notes.send("n1", "m2", "save", { text: "fix kernel.ts" }), "saved")).toEqual([{ id: 2 }])
    const found = Notes.heard(yield* Notes.send("n1", "m3", "find", { text: "tea" }), "found")
    expect(found[0]!.notes.map((n) => n.id)).toEqual([1])
    expect((yield* Notes.send("n1", "m4", "archive", { id: 1 }))[0]!.event).toBe("archived")
    expect((yield* Notes.send("n1", "m5", "archive", { id: 1 }))[0]!.event).toBe("missing")
    const all = Notes.heard(yield* Notes.send("n1", "m6", "find", { text: "" }), "found")
    expect(all[0]!.notes.map((n) => n.id)).toEqual([2])
  }).pipe(Effect.provide(app(tmp()))))
