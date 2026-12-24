/**
 * A link ties two lives: when one ends badly the other ends too, or hears of it when it lists the `exit` input.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Effect, Option, Schema } from "effect"
import { State, Step } from "../kalfa/index.ts"
import * as Life from "./Life.ts"
import { forget } from "./Names.ts"

/**
 * The message a process gets instead of ending, when its program lists it as the input `exit`. Listing it is the trap.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export const Exit = Schema.Struct({ pid: Schema.optionalKey(Schema.String), reason: Life.Reason })

const self = Effect.gen(function*() {
  const directory = yield* Life.Directory
  const key = (yield* State.CurrentProcess).id
  return Option.map(yield* directory.find({ key }), (where) => where.pid)
})

type Needs = Life.Acting | Life.Directory | State.CurrentProcess

/**
 * Ties this life to the one that holds a name now. It returns that life's pid, or none when there is none, and then
 * ties nothing.
 *
 * @stability experimental
 * @category operations
 * @since 0.1.0
 */
export const link = (name: string): Effect.Effect<Option.Option<string>, never, Needs> =>
  Effect.gen(function*() {
    const mine = yield* self
    const other = yield* Life.whereis(name)
    if (Option.isNone(mine) || Option.isNone(other)) return Option.none()
    if (mine.value !== other.value.pid) yield* Life.ask({ _tag: "link", self: mine.value, pid: other.value.pid })
    return Option.some(other.value.pid)
  })

/**
 * Unties this life from another, both ways.
 *
 * @stability experimental
 * @category operations
 * @since 0.1.0
 */
export const unlink = (pid: string): Effect.Effect<void, never, Needs> =>
  Effect.flatMap(self, (mine) =>
    Option.isNone(mine) ? Effect.void : Life.ask({ _tag: "unlink", self: mine.value, pid }))

/**
 * Sends an exit signal to one life. `shutdown` is a message to a process that traps and ends any other. `kill` ends it
 * at once. A life that is over gets nothing, and neither does the next one under its name.
 *
 * @stability experimental
 * @category operations
 * @since 0.1.0
 */
export const signal = (pid: string, signal: "shutdown" | "kill"): Effect.Effect<void, never, Life.Acting> =>
  Life.ask({ _tag: "signal", pid, signal })

/** The lives tied to one life. Each link is kept at both ends. */
const links = State.family((pid: string) =>
  State.make(`links/${pid}`, { schema: Schema.Array(Schema.String), defaultValue: () => [] })
)

const without = (at: string, pid: string) =>
  Effect.gen(function*() {
    const rest = (yield* State.get(links(at))).filter((other) => other !== pid)
    yield* rest.length === 0 ? forget(links(at)) : State.set(links(at), rest)
  })

/** @internal */
export const tie = Effect.fnUntraced(function*(a: string, b: string) {
  if (a === b) return
  yield* State.update(links(a), (all) => all.includes(b) ? all : [...all, b])
  yield* State.update(links(b), (all) => all.includes(a) ? all : [...all, a])
})

/** @internal */
export const untie = Effect.fnUntraced(function*(a: string, b: string) {
  yield* without(a, b)
  yield* without(b, a)
})

/** @internal Unties a life that ended from every other, and returns those. */
export const takeAll = Effect.fnUntraced(function*(pid: string) {
  const all = yield* State.get(links(pid))
  yield* Effect.forEach(all, (other) => without(other, pid), { discard: true })
  yield* forget(links(pid))
  return all
})
