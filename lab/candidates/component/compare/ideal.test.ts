import { it } from "@effect/vitest"
import { Array, Effect } from "effect"
import { expect } from "vitest"
import { Journal, Process, Program, State } from "../../../contenders/ideal/kalfa/index.ts"
import * as Sequence from "../../../contenders/ideal/lib/Sequence.ts"
import * as Undo from "../../../contenders/ideal/lib/Undo.ts"
import { Note, noteIds, Notes, notes, Saved } from "../../../contenders/ideal/programs/Notes.ts"
import { audited, Limited, limit, trail } from "./ideal.ts"

it.effect("audit and rate limit on ideal's Notes: what the author types", () => Effect.gen(function*() {
  const saves = limit("save", { max: 1, per: "1 minute" }) // 1: the instance
  const { redo: _r, undo: _u, ...own } = Notes.inputs
  const Both = Program.make("notes", {
    ...audited({ // 2: around the record
      ...own,
      save: Program.input({ payload: own.save.payload, says: [Saved, Limited] }, function*({ text }) { // 3: one more event in `says`
        const limited = yield* saves.take // 4
        if (limited !== undefined) return limited // 5: a forgotten line compiles, and nothing is limited
        const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false })
        yield* State.update(notes, Array.append(note))
        return new Saved({ note })
      })
    }),
    ...Undo.inputs({ keep: [Sequence.state(noteIds), saves.state, trail] }) // 6, 7: two more names for Undo to leave alone
  })
  const process = yield* Process.make(Both, { id: "n" })
  yield* process.send.save({ text: "one" })
  expect((yield* process.send.save({ text: "two" }))[0]?._tag).toBe("limited")
  yield* process.send.undo({})
  expect((yield* process.query(State.get(trail))).map((line) => line.took)).toEqual(["save", "save"])
}).pipe(Effect.provide(Journal.layerMemory())))
