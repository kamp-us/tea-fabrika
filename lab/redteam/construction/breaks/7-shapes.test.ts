/** What shape a library or a shared state can have in this form. */
import { Context, Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Middleware } from "../../../findings/construction/kalfa/index.ts"
import { folder, handlers, none, one, opening, P, Program, rows, State, Texts, Zero } from "../kit.ts"

describe("a library that wraps a program from outside", () => {
  it("M1: a middleware's layer is built outside the process, so it cannot make a private state: the page's `pipe(Undo.undoable)` is closed to this form as it stands", async () => {
    class Count extends Middleware.Service<Count>()("test/Count") {}
    const layer = Layer.effect(Count, Effect.map(State.make("count/steps", Zero), (steps) => ((step: any) => Effect.tap(step, () => State.update(steps, (n) => n + 1))) as any))
    const counted = P.pipe(Program.middleware(Count)) as any
    const program = counted.toLayer(Effect.map(State.make("texts", Texts), (texts) => ({ ...handlers(texts), ...none }))).pipe(Layer.provide(layer as any))
    expect(await opening(folder(), program, counted)).toEqual([expect.stringMatching(/a state is made while a program is constructed|Service not found/)])
  })
})

describe("two programs merged into one process that share a state on purpose", () => {
  const Reader = Program.make("reader", { inputs: { look: {} }, events: { seen: { texts: Schema.Array(Schema.String) } } })
  const Both = Program.merge(P, Reader) as any
  it("M2: each part makes its own handles, so the plain way is refused as a clash, and no second way is offered", async () => {
    const mine = P.toLayer(Effect.map(State.make("texts", Texts), (texts) => ({ ...handlers(texts), ...none })) as any)
    const theirs = Reader.toLayer(Effect.map(State.make("texts", Texts), (texts) => ({ look: () => Effect.flatMap(State.get(texts), (texts) => Reader.emit("seen", { texts })) })) as any)
    const whole = Both.toLayer(Effect.map(State.make("texts", Texts), (texts) => ({ ...handlers(texts), ...none }))).pipe(Layer.provideMerge(theirs as any))
    expect(await opening(folder(), whole, Both)).toEqual([`two states are named "texts"`])
    void mine
  })
})
void [Context, one, rows]
