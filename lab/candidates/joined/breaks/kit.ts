/** Shared by the breaks: a small program that keeps texts, and helpers that open, refuse and read. */
import { Array, Effect, Schema } from "effect"
import { Process, Program, State } from "../kalfa/index.ts"
import * as Undo from "../lib/Undo.ts"
import * as Disk from "../test/disk.ts"
import { one, rows, said, until } from "../test/support.ts"
import { join } from "node:path"
import { Exit, Layer, ManagedRuntime, Scope } from "effect"

export { folder, gate, one, rows, said, sleep, until } from "../test/support.ts"
export { Undo }
export { Command, Connection, Process, Program, State, Step } from "../kalfa/index.ts"

export const Texts = { schema: Schema.Array(Schema.String), defaultValue: (): ReadonlyArray<string> => [] }
export const Zero = { schema: Schema.Int, defaultValue: () => 0 }

/** Takes a text, shows all texts, undoes. */
export const P = Program.make("p", {
  inputs: { save: { text: Schema.String }, ...Undo.inputs },
  events: Undo.events,
  views: { all: Texts.schema }
})
export const none = { undo: () => Effect.void, redo: () => Effect.void }
export const handlers = (texts: State.State<ReadonlyArray<string>>) => ({
  save: ({ text }: { readonly text: string }) => State.update(texts, Array.append(text))
})
/** Runs `before` in construction, then makes `texts`. */
export const plain = (before: Effect.Effect<unknown, never, any> = Effect.void): any =>
  P.toLayer(Effect.gen(function*() {
    yield* before
    const texts = yield* State.make("texts", Texts)
    yield* P.view("all", State.get(texts))
    return { ...handlers(texts), ...none }
  }) as any)
export const undoable = (before: Effect.Effect<unknown, never, any> = Effect.void, name = "texts", options: object = {}): any =>
  P.toLayer(Effect.gen(function*() {
    yield* before
    const texts = yield* State.make(name, { ...Texts, ...options })
    yield* P.view("all", State.get(texts))
    return { ...handlers(texts), ...(yield* Undo.make()) }
  }) as any)

type Copy = { readonly p: Process.Process<any>; readonly run: <A>(effect: Effect.Effect<A, any, any>) => Promise<A> }
export const view = (copy: any, name = "all"): Promise<any> => (copy as Copy).run((copy as Copy).p.view(name))
export const all = (copy: any) => view(copy)
export const asked = (copy: any): Promise<ReadonlyArray<Process.Request>> => copy.run(copy.p.requests)
/** Waits until every message is handled and no outside work is under way. */
export const quiet = async (dir: string, copy: any, id = "p") => {
  await until(async () =>
    (rows(dir, `steps/${id}`).at(-1)?.body.cursor ?? 0) >= rows(dir, `inbox/${id}`).length && (await asked(copy)).every(({ stuck }) => stuck !== undefined))
}
/** What undo and redo said last. */
export const lastSaid = (dir: string) => said(dir).at(-1)
export const undo = async (dir: string, copy: any, way: "undo" | "redo" = "undo") => {
  await copy.tell(way)
  return lastSaid(dir)
}
/** The reasons a start was refused, or `"opened"`. */
export const opening = (dir: string, layer: any, program: any = P, options: object = {}): Promise<ReadonlyArray<string> | "opened"> =>
  one(dir, program, layer, options).then(async (copy) => (await copy.kill(), "opened" as const), (error) => error.problems ?? [`defect: ${error}`])
/** What an open would do, without doing it. */
export const looking = async (dir: string, layer: any, program: any = P): Promise<Process.Look> => {
  const disk = Disk.open(join(dir, "ledger.db"))
  const runtime = ManagedRuntime.make(Layer.provideMerge(layer, disk.layer) as Layer.Layer<any>)
  try {
    return await runtime.runPromise(Process.look(program, { id: "p" }) as any)
  } finally {
    disk.kill()
  }
}
/** Opens with a disk that dies at the nth statement of the open. Says whether it got open. */
export const cutOpen = async (dir: string, layer: any, n: number, settings: object) => {
  const disk = Disk.open(join(dir, "ledger.db"), { grain: "statement" })
  const runtime = ManagedRuntime.make(Layer.provideMerge(layer, disk.layer) as Layer.Layer<any>)
  const scope = Effect.runSync(Scope.make())
  await runtime.runPromise(Effect.void) // The ledger makes its tables here.
  disk.killAt(n)
  const opened = await Promise.race([
    runtime.runPromise(Scope.provide(Process.make(P, { id: "p", settings } as any) as any, scope) as any).then(() => true, () => false),
    disk.died.then(() => false)
  ])
  disk.kill()
  await Effect.runPromise(Scope.close(scope, Exit.void).pipe(Effect.timeout("100 millis"), Effect.ignore))
  return opened
}
