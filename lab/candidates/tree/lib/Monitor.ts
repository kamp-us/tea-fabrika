/**
 * A monitor tells one process, once, that a life of another ended, and why.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Effect, Option, Schema } from "effect"
import { Program, State, Step } from "../kalfa/index.ts"
import * as Life from "./Life.ts"
import { forget } from "./Names.ts"

/**
 * The message a watcher gets. `pid` is left out when there was no life to watch, and the reason is then `noproc`.
 *
 * `progressed` says whether that life handled a message to its end.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export const Down = Schema.Struct({
  ref: Schema.String,
  process: Schema.String,
  pid: Schema.optionalKey(Schema.String),
  reason: Life.Reason,
  progressed: Schema.Boolean
})
/**
 * The message a watcher gets.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export type Down = typeof Down.Type

/**
 * Watches the life that holds a name now, and returns the monitor's ref.
 *
 * **Details**
 *
 * `watcher` and `input` say which of the running program's inputs takes the message. An input that does not take a
 * {@link Down} does not compile. A monitor belongs to the process, not to one life of it.
 *
 * It is bound to the life that is live at the call. When there is none, it is bound to the one that is starting when the
 * tree takes the request, such as a child started in this very step.
 *
 * **Example** (Hearing that a worker ended)
 *
 * ```ts
 * const Lander = Program.make("lander", { inputs: { watch: { name: Schema.String }, down: Monitor.Down } })
 *   .pipe(Life.acting)
 *
 * const handlers = { watch: ({ name }) => Monitor.monitor(Lander, "down", name), ... }
 * ```
 *
 * @stability experimental
 * @category operations
 * @since 0.1.0
 */
export const monitor = <P extends Program.Any>(
  _watcher: P,
  input: Life.InputTaking<P, Down>,
  name: string
): Effect.Effect<string, never, Life.Acting | Life.Directory | State.CurrentProcess | Program.Running<P["name"]>> =>
  Effect.gen(function*() {
    const ref = yield* Life.makeRef
    const found = yield* Life.whereis(name)
    yield* Life.ask({
      _tag: "monitor",
      ref,
      input,
      name,
      ...(Option.isSome(found) ? { pid: found.value.pid } : {})
    })
    return ref
  })

/**
 * Stops a monitor of this process. A message already on its way still comes.
 *
 * @stability experimental
 * @category operations
 * @since 0.1.0
 */
export const demonitor = (ref: string): Effect.Effect<void, never, Life.Acting> => Life.ask({ _tag: "demonitor", ref })

const Kept = Schema.Struct({ ref: Schema.String, input: Schema.String, watcher: Schema.String })

/** The monitors on one life. */
const monitors = State.family((pid: string) =>
  State.make(`monitors/${pid}`, { schema: Schema.Array(Kept), defaultValue: () => [] })
)
/** Which life a ref watches. */
const watched = State.family((ref: string) =>
  State.make(`monitored/${ref}`, { schema: Schema.String, defaultValue: () => "" })
)

/** @internal */
export const add = Effect.fnUntraced(function*(pid: string, kept: typeof Kept.Type) {
  yield* State.update(monitors(pid), (all) => [...all, kept])
  yield* State.set(watched(kept.ref), pid)
})

/** @internal */
export const remove = Effect.fnUntraced(function*(watcher: string, ref: string) {
  if (!ref.startsWith(`${watcher}/`)) return
  const pid = yield* State.get(watched(ref))
  if (pid === "") return
  yield* State.update(monitors(pid), (all) => all.filter((kept) => kept.ref !== ref))
  yield* forget(watched(ref))
})

/** @internal Takes every monitor on a life off, and returns them, so that each fires once. */
export const takeAll = Effect.fnUntraced(function*(pid: string) {
  const all = yield* State.get(monitors(pid))
  yield* forget(monitors(pid))
  yield* Effect.forEach(all, ({ ref }) => forget(watched(ref)), { discard: true })
  return all
})
