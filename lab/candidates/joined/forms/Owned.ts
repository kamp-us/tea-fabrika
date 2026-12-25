/**
 * The other form: a state is declared beside its program and through it, and not while the program is made.
 *
 *   const { state, toLayer } = Owned.of(Notes)
 *   const notes = state("notes", { schema, defaultValue })
 *   export const NotesLayer = toLayer({ save: ... })
 *
 * It is a way to write, on the same kernel: the same checks at the start, the same records. Libraries, commands and views still go in
 * construction, and both forms can stand in one program.
 */
import { Effect, type Schema } from "effect"
import { type Program, State } from "../kalfa/index.ts"

export const of = <P extends Program.Any>(program: P) => {
  const states = new Map<string, State.Any>()
  let implemented = false
  return {
    state: <S extends Schema.Codec<any, any>>(name: string, options: State.Options<S>): State.State<S["Type"]> => {
      if (implemented) throw new Error(`"${name}" was declared after "${program.name}" was implemented: its file was loaded too late`)
      if (states.has(name)) throw new Error(`two states of "${program.name}" are named "${name}"`)
      const made = State.describe(name, options)
      states.set(name, made)
      return made
    },
    toLayer: ((built: unknown) => {
      implemented = true
      const adopt = Effect.forEach([...states.values()], State.adopt, { discard: true })
      return (program as any).toLayer(Effect.andThen(adopt, Effect.isEffect(built) ? built : Effect.succeed(built)))
    }) as unknown as P["toLayer" & keyof P]
  }
}
