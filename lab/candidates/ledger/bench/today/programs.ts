/** What `bench/bytes.ts` runs on today's product. `a1.mjs` copies this folder beside its copy of `contenders/today`. */
import { Program, State } from "@kalfa/program"

import * as Plain from "../programs/notes.fab.ts"
import * as Kept from "./notes-kept.fab.ts"

const { Schema } = Program
const Note = Schema.Struct({ id: Schema.Int, text: Schema.NonEmptyString, archived: Schema.Boolean })
const Ear = Schema.Struct({ times: Schema.Int, first: Schema.Int, last: Schema.Int })
const ear = State.make("ear", { schema: Ear, defaultValue: () => ({ times: 0, first: 0, last: 0 }) })

export const make = (kept: boolean) => {
  const declaration = Program.make("hear", {
    args: {},
    events: { told: Program.say(Ear, () => "quiet") },
    outputs: {},
    startup: { actions: [] },
    inputs: {
      heard: (kept ? Schema.Struct({ notes: Schema.Array(Note) }) : Note as any).annotate({ actions: ["hear"], description: "Hear." }),
      tell: Schema.Struct({}).annotate({ actions: ["tell"], description: "Tell." })
    },
    needs: []
  } as any) as any
  const implementation = Program.implement(declaration, {
    inputs: {
      heard: (word: any) =>
        Program.gen(function*() {
          const size = kept ? word.notes.length : word.id
          const { first, times } = yield* ear
          yield* ear.set({ times: times + 1, first: first || size, last: size })
        }),
      tell: () => Program.gen(function*() {
        yield* Program.emit(declaration, "told", yield* ear)
      })
    }
  } as any)
  return { notes: kept ? Kept : Plain, hear: { declaration, implementation } }
}
