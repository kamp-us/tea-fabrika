/** What the compiler says no to. Each line below an expected error compiles in no version of this kernel. The type check is the test. */
import { Context, Effect, Schema } from "effect"
import { it } from "vitest"
import { Command, Connection, type Process, Program, State, Step } from "../kalfa/index.ts"
import { Brief } from "../programs/Brief.ts"
import type { Notes } from "../programs/Notes.ts"

const A = Program.make("a", {
  inputs: { put: { n: Schema.Int }, ask: {} },
  replies: { ask: Schema.Int },
  events: { done: { n: Schema.Int } },
  views: { n: Schema.Int }
})
const n_ = { schema: Schema.Int, defaultValue: () => 0 }

export const mistakes = Effect.gen(function*() {
  const n = yield* State.make("n", n_)
  const command = yield* Command.make("c", { payload: { n: Schema.Int }, success: Schema.Void, run: () => Effect.void, onSuccess: () => Effect.void })
  const good = { put: ({ n: by }: { readonly n: number }) => State.set(n, by), ask: () => State.get(n) }
  A.of(good)
  // @ts-expect-error an input with no handler
  A.of({ put: good.put })
  // @ts-expect-error a handler for no input
  A.of({ ...good, other: () => Effect.void })
  // @ts-expect-error a reply of another type
  A.of({ ...good, ask: () => Effect.succeed("one") })
  // @ts-expect-error a state holds one type
  State.set(n, "one")
  // @ts-expect-error an event with another payload
  A.emit("done", { n: "one" })
  // @ts-expect-error an event that is not declared
  A.emit("over", { n: 1 })
  // @ts-expect-error a command with another payload
  Command.request(command, { n: "one" })
  // @ts-expect-error a view that is not declared
  A.view("other", State.get(n))
  // @ts-expect-error a view of another type
  A.view("n", Effect.succeed("one"))
  // @ts-expect-error a view reads, and never writes
  yield* A.view("n", State.updateAndGet(n, (n) => n + 1))
  return A.of(good)
})
// @ts-expect-error a step cannot be taken in construction, only a handler takes one
A.toLayer(Effect.gen(function*() { const n = yield* State.make("n", n_); yield* State.set(n, 1); return A.of({ put: () => Effect.void, ask: () => State.get(n) }) }))
// @ts-expect-error a state cannot be made in a step
A.toLayer({ put: () => State.make("n", n_), ask: () => Effect.succeed(1) })
export const wire = (notes: Process.Process<typeof Notes>, brief: Process.Process<typeof Brief>) => {
  // @ts-expect-error a found list is no change of a path
  Connection.make("w", { from: notes, event: "found", to: brief, input: "changed" })
  return Connection.make("w", { from: notes, event: "found", to: brief, input: "heard" })
}
class Host extends Context.Service<Host, { readonly ask: Effect.Effect<void> }>()("test/Host") {}
// @ts-expect-error a watcher cannot take a service of the host either
A.toLayer(Effect.gen(function*() { yield* Step.after("w", () => Host.use(({ ask }) => ask)); return A.of({ put: () => Effect.void, ask: () => Effect.succeed(1) }) }))
it("is checked by the compiler", () => undefined)
