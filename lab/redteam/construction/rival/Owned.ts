/**
 * Way 5 of the report, built: a state is made beside its program and through it, `const notes = Owned.state(Notes, "notes", ...)`.
 * It sits on the study's kernel as it is. A state is a plain key here, so one handle serves every process, a test and a page.
 */
import { Effect, type Schema } from "effect"
import * as Base from "../../../candidates/ledger/kalfa/State.ts"
import { claiming } from "../../../findings/construction/kalfa/Names.ts"
import type { Program, Step } from "../../../findings/construction/kalfa/index.ts"

const owned = new WeakMap<object, { readonly states: Array<Base.Any>; closed: boolean }>()
const of = (program: Program.Any) => {
  const known = owned.get(program) ?? { states: [], closed: false }
  owned.set(program, known)
  return known
}
export const state = <S extends Schema.Codec<any, any>>(
  program: Program.Any,
  name: string,
  options: { readonly schema: S; readonly defaultValue: () => S["Type"]; readonly renamedFrom?: ReadonlyArray<string>; readonly reversible?: boolean }
): Base.State<S["Type"]> => {
  const all = of(program)
  if (all.closed) throw new Error(`"${name}" was made after "${program.name}" was implemented: its file was loaded too late`)
  const made = Base.make(name, options).annotate(Base.Reversible, options.reversible ?? true)
  all.states.push(made)
  return made
}
/** The handlers, as today. What the program owns is claimed before anything else is done. */
export const implement = <P extends Program.Any, H>(program: P, handlers: H): any => {
  const all = of(program)
  all.closed = true
  return (program as any).toLayer(Effect.as(claimAll(program), handlers))
}
/** Tells the kernel's set every state the program owns. It needs no layer and runs nothing of the program. */
export const claimAll = (program: Program.Any) => claiming((names) => of(program).states.forEach((state) => names.claim(state)))

/** Reading and writing that also ask for the owner, as `Program.emit` does already. So a handler of another program does not compile. */
export const owner = <const P extends Program.Any>(program: P) => ({
  state: <S extends Schema.Codec<any, any>>(name: string, options: Parameters<typeof state<S>>[2]) => {
    const made = state(program, name, options)
    type Here = Program.Running<P["name"]>
    return {
      get: Base.get(made) as Effect.Effect<S["Type"], never, Base.CurrentProcess | Here>,
      set: (value: S["Type"]) => Base.set(made, value) as Effect.Effect<void, never, Step.CurrentStep | Here>
    }
  }
})
