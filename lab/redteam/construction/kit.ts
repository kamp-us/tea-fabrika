/** Shared by the breaks: a small program that keeps texts, and helpers that open, refuse and read. The kernel is imported as it is. */
import { Array, Effect, Schema } from "effect"
import { Program, State } from "../../findings/construction/kalfa/index.ts"
import * as Undo from "../../findings/construction/lib/Undo.ts"
import { one } from "../../findings/construction/test/support.ts"

export { Host, Process, Program, Step } from "../../findings/construction/kalfa/index.ts"
export { State, Undo }
export { folder, gate, one, rows, said, sleep, until } from "../../findings/construction/test/support.ts"
export * as Sequence from "../../findings/construction/lib/Sequence.ts"
export * as Every from "../../findings/construction/lib/Every.ts"

export const fresh = <S extends Schema.Codec<any, any>>(schema: S, value: S["Type"]) =>
  (schema as any).pipe(Schema.withConstructorDefault(Effect.succeed(value))) as Schema.Codec<S["Type"], any> & {
    readonly "~type.constructor.default": "with-default"
  }
export const Texts = fresh(Schema.Array(Schema.String), [])
export const Zero = fresh(Schema.Int, 0)

/** Takes a text, says all texts, undoes. */
export const P = Program.make("p", {
  inputs: { save: { text: Schema.String }, all: {}, ...Undo.inputs },
  events: { all: { texts: Schema.Array(Schema.String) }, ...Undo.events }
})
export const none = { undo: () => Effect.void, redo: () => Effect.void }
export const handlers = (texts: State.State<ReadonlyArray<string>>) => ({
  save: ({ text }: { readonly text: string }) => State.update(texts, Array.append(text)),
  all: () => Effect.flatMap(State.get(texts), (texts) => P.emit("all", { texts }))
})
/** Runs `before` in construction, then makes `texts`. */
export const plain = (before: Effect.Effect<unknown, never, any> = Effect.void): any =>
  P.toLayer(Effect.andThen(before, Effect.map(State.make("texts", Texts), (texts) => ({ ...handlers(texts), ...none }))) as any)
export const undoable = (before: Effect.Effect<unknown, never, any> = Effect.void): any =>
  P.toLayer(Effect.gen(function*() {
    yield* before
    const texts = yield* State.make("texts", Texts)
    const undo = yield* Undo.make()
    return undo.around(handlers(texts))
  }) as any)

type Copy = { readonly tell: (tag: string, data?: unknown) => Promise<ReadonlyArray<any>> }
export const all = async (copy: Copy) => (await copy.tell("all"))[0].texts
/** The reasons a start was refused, or `"opened"`. */
export const opening = (dir: string, layer: any, program: any = P): Promise<ReadonlyArray<string> | "opened"> =>
  one(dir, program, layer).then(async (copy) => (await copy.kill(), "opened" as const), (error) => error.problems ?? [`defect: ${error}`])
