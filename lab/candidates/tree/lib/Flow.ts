/**
 * Starts children one after another, each when the one before is ready, and takes them all back when one cannot start.
 *
 * It is a program like `Supervisor`, over the same requests. It restarts nothing.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Effect, Layer, Schema } from "effect"
import { Program, State, Step } from "../kalfa/index.ts"
import * as Life from "./Life.ts"
import * as Monitor from "./Monitor.ts"
import type { Child } from "./Supervisor.ts"

/**
 * Declares a flow. It says `started` once every child is ready, and `lost` when one ends after that.
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const make = <const Name extends string>(name: Name) =>
  Program.make(name, {
    inputs: { ready: Life.Ready, down: Monitor.Down },
    events: { started: {}, lost: { name: Schema.String, reason: Life.Reason } }
  }).pipe(Life.acting)

/** How many children were asked for so far. */
const asked = State.make("asked", { schema: Schema.Int, defaultValue: () => 0 })
const ready = State.make("ready", { schema: Schema.Int, defaultValue: () => 0 })

/**
 * Implements a flow.
 *
 * **Details**
 *
 * A child that cannot start, or that ends before the last one is ready, ends the flow as a defect. The children it
 * started then end, last first. A process that somebody else runs under one of the names is left alone.
 *
 * @stability experimental
 * @category layers
 * @since 0.1.0
 */
export const layer = <Name extends string>(
  self: ReturnType<typeof make<Name>>,
  children: ReadonlyArray<Child>
): Layer.Layer<Program.Implementation<Name>> => {
  const flow = self as unknown as ReturnType<typeof make<"flow">>
  const start = Effect.gen(function*() {
    const next = children[yield* State.modify(asked, (n) => [n, n + 1])]
    if (next === undefined) return yield* flow.emit("started", {})
    yield* Life.ask(yield* next.request({ ref: yield* Life.makeRef, input: "down" }, "ready"))
  })
  return flow.toLayer(Effect.gen(function*() {
    yield* Step.run(Effect.gen(function*() {
      if ((yield* State.get(asked)) === 0) yield* start
    }))
    return flow.of({
      ready: () => Effect.andThen(State.update(ready, (n) => n + 1), start),
      down: Effect.fnUntraced(function*({ process: name, reason }) {
        if ((yield* State.get(ready)) < children.length) return yield* Life.fail("StartFailed")
        yield* flow.emit("lost", { name, reason })
        yield* Life.ask({ _tag: "release", name })
      })
    })
  })).pipe(Layer.provide(Life.layer)) as never
}
