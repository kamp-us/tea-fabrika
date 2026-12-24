import { Effect, Schema } from "effect"
import { program, state, step } from "../kernel.ts"
import { Note } from "./notes.ts"
import { Change } from "./watch.ts"

const known = state("known", Schema.Array(Note), () => [])
const told = state("told", Schema.Record(Schema.String, Schema.Array(Schema.Number)), (): Record<string, ReadonlyArray<number>> => ({}))
export const heardCount = state("heard-count", Schema.Number, () => 0)

export const Brief = program("brief", {
  inputs: {
    heard: Schema.Struct({ notes: Schema.Array(Note) }),
    changed: Change
  },
  events: {
    matched: Schema.Struct({ path: Schema.String, notes: Schema.Array(Note) }),
    unmatched: Schema.Struct({ path: Schema.String }),
    repeated: Schema.Struct({ path: Schema.String })
  }
})

export const BriefLive = Brief.toLayer({
  heard: ({ notes }) =>
    step("heard", Effect.gen(function*() {
      yield* known.set(notes)
      yield* heardCount.update((n) => n + 1)
    })),

  changed: ({ change, path }) =>
    step("changed", Effect.gen(function*() {
      const about = (yield* known.get).filter((n) => n.text.includes(path))
      const ids = about.map((n) => n.id)
      const key = `${change} ${path}`
      const before = (yield* told.get)[key]
      if (before && before.join() === ids.join()) return yield* Brief.say("repeated", { path })
      yield* told.update((all) => ({ ...all, [key]: ids }))
      yield* about.length > 0 ? Brief.say("matched", { path, notes: about }) : Brief.say("unmatched", { path })
    }))
})
