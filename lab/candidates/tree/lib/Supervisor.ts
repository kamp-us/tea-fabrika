/**
 * A supervisor is a program whose state is its children and whose messages are their ends.
 *
 * It starts them, starts one again after a defect as its restart policy says, and stops them all when it ends itself.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Clock, Duration, Effect, Exit, Layer, Schedule, Schema } from "effect"
import { Program, State, Step } from "../kalfa/index.ts"
import * as Life from "./Life.ts"
import * as Monitor from "./Monitor.ts"

/**
 * One child of a supervisor.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Child {
  readonly name: string
  /** @internal */
  readonly request: (watch: { readonly ref: string; readonly input: string }, ready?: string) => Effect.Effect<Life.Request>
}

/**
 * Describes a child.
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const child = <P extends Program.Any>(program: P, options: Life.StartOptions<P>): Child => ({
  name: options.name,
  request: (watch, ready) =>
    Life.startRequest(program, { ...options, held: true, watch, ...(ready === undefined ? {} : { ready }) } as never)
})

const inputs = {
  down: Monitor.Down,
  revive: Schema.Struct({ name: Schema.String }).annotate({
    description: "Start a child again that was given up, with a whole restart budget."
  })
}
const events = {
  restarting: { name: Schema.String, reason: Life.Reason, restarts: Schema.Int, wait: Schema.Finite },
  gaveUp: { name: Schema.String, reason: Life.Reason, restarts: Schema.Int }
}

/**
 * Declares a supervisor.
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const make = <const Name extends string>(name: Name) => Program.make(name, { inputs, events }).pipe(Life.acting)

/** `at` holds the time of each defect since the child last made progress. */
const Kept = Schema.Struct({
  status: Schema.Literals(["new", "up", "waiting", "spent", "gone"]),
  at: Schema.Array(Schema.Finite),
  due: Schema.Finite
})

/**
 * Asks a schedule about a past it did not see: it is stepped again through every time on record.
 *
 * A `Schedule` keeps its count in memory. The times are what is saved, so the count survives any stop.
 */
const next = Effect.fnUntraced(function*(schedule: Schedule.Schedule<unknown, Life.Reason>, at: ReadonlyArray<number>, reason: Life.Reason) {
  const step = yield* Schedule.toStep(schedule)
  let wait: Duration.Duration | undefined
  for (const time of at) {
    const exit = yield* Effect.exit(step(time, reason) as Effect.Effect<[unknown, Duration.Duration], unknown>)
    if (Exit.isFailure(exit)) return undefined
    wait = exit.value[1]
  }
  return wait
})

/**
 * Implements a supervisor.
 *
 * **Details**
 *
 * - Children start in order. Only a defect starts one again. One that finished, or that somebody stopped, stays down.
 * - `restart` is asked at each defect, for each child alone, and counts from zero once a life handled a message.
 * - The wait is kept as a point in time. A stop of the host neither shortens it nor starts it again.
 * - `spent` says what happens when the schedule ends: only that child stays down (`"child"`), or the supervisor stops
 *   the others too and ends as a defect, so that whoever watches it hears (`"all"`).
 *
 * **Example** (Notes and Watch under one supervisor)
 *
 * ```ts
 * const Desk = Supervisor.make("desk")
 * const DeskLayer = Supervisor.layer(Desk, {
 *   children: [Supervisor.child(Notes, { name: "notes" })],
 *   restart: Schedule.exponential("1 second").pipe(Schedule.upTo({ times: 3 }))
 * })
 * ```
 *
 * @stability experimental
 * @category layers
 * @since 0.1.0
 */
export const layer = <Name extends string>(
  self: ReturnType<typeof make<Name>>,
  options: {
    readonly children: ReadonlyArray<Child>
    readonly restart: Schedule.Schedule<unknown, Life.Reason>
    readonly spent?: "child" | "all"
  }
): Layer.Layer<Program.Implementation<Name>> => {
  const kept = State.family((name: string) =>
    State.make(`child/${name}`, { schema: Kept, defaultValue: () => ({ status: "new" as const, at: [], due: 0 }) })
  )
  const put = (name: string, next: typeof Kept.Type) => State.set(kept(name), next)
  const watch = Effect.map(Life.makeRef, (ref) => ({ ref, input: "down" }))
  const again = (name: string) => Effect.flatMap(watch, (watch) => Life.ask({ _tag: "restart", name, watch }))
  const supervisor = self as unknown as ReturnType<typeof make<"supervisor">>

  return supervisor.toLayer(Effect.gen(function*() {
    const scope = yield* Effect.scope
    const process = yield* Step.Self

    /** Starts a child again when its wait is over, unless something else happened to it by then. */
    const wake = (name: string, due: number) =>
      Effect.gen(function*() {
        yield* Effect.sleep(Math.max(0, due - (yield* Clock.currentTimeMillis)))
        yield* Step.run(Effect.gen(function*() {
          const now = yield* State.get(kept(name))
          if (now.status !== "waiting" || now.due !== due) return
          yield* put(name, { ...now, status: "up" })
          yield* again(name)
        })).pipe(Effect.provideService(Step.Self, process))
      }).pipe(Effect.forkIn(scope))

    yield* Step.run(Effect.forEach(options.children, ({ name, request }) =>
      Effect.gen(function*() {
        const now = yield* State.get(kept(name))
        if (now.status !== "new") return
        yield* put(name, { ...now, status: "up" })
        yield* Life.ask(yield* request(yield* watch))
      })))
    for (const { name } of options.children) {
      const now = yield* State.get(kept(name))
      if (now.status === "waiting") yield* wake(name, now.due)
    }

    return supervisor.of({
      down: Effect.fnUntraced(function*({ process: name, progressed, reason }) {
        const before = yield* State.get(kept(name))
        if (before.status !== "up") return
        if (reason._tag !== "defect") return yield* put(name, { ...before, status: "gone" })
        const now = yield* Clock.currentTimeMillis
        const at = [...(progressed ? [] : before.at), now]
        const wait = yield* next(options.restart, at, reason)
        if (wait === undefined) {
          yield* put(name, { status: "spent", at, due: 0 })
          yield* supervisor.emit("gaveUp", { name, reason, restarts: at.length - 1 })
          if (options.spent === "all") yield* Life.fail("RestartsSpent")
          return
        }
        const due = now + Duration.toMillis(wait)
        yield* put(name, { status: "waiting", at, due })
        yield* supervisor.emit("restarting", { name, reason, restarts: at.length, wait: Duration.toMillis(wait) })
        yield* wake(name, due)
      }),
      revive: Effect.fnUntraced(function*({ name }) {
        if ((yield* State.get(kept(name))).status !== "spent") return
        yield* put(name, { status: "up", at: [], due: 0 })
        yield* again(name)
      })
    })
  })).pipe(Layer.provide(Life.layer)) as never
}
