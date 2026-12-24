/**
 * The process table: an ordinary program that holds who runs, under which name, and what follows when one ends.
 *
 * It decides and it never acts. `Tree` makes the running fibers match what it says, and tells it what happened.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Context, Effect, Layer, Option, Schema } from "effect"
import { Program, State } from "../kalfa/index.ts"
import * as Life from "./Life.ts"
import * as Link from "./Link.ts"
import * as Monitor from "./Monitor.ts"
import * as Names from "./Names.ts"
import * as Sequence from "./Sequence.ts"

/**
 * One process on record. Its `key` names its journal, and `key` with `life` is its pid.
 *
 * - `held`: its name stays its parent's after a defect, so that the parent can start its next life.
 * - `handled`: how many messages it had handled when its last life ended.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export const Entry = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  program: Schema.String,
  args: Schema.Json,
  parent: Schema.String,
  held: Schema.Boolean,
  within: Schema.Finite,
  life: Schema.Int,
  status: Schema.Literals(["starting", "live", "down", "ended"]),
  handled: Schema.Int,
  ready: Schema.optionalKey(Schema.String),
  stop: Schema.optionalKey(Schema.Struct({ reason: Life.Reason, kill: Schema.Boolean }))
})
/**
 * One process on record.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export type Entry = typeof Entry.Type

/** @internal */
export const pidOf = (entry: Entry): string => `${entry.key}.${entry.life}`

/** @internal The caller that is no process. */
export const app = "app"

/**
 * The table's protocol. `asked` comes from a process or the app. The others are the host's reports.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export const Table = Program.make("table", {
  inputs: {
    asked: { from: Schema.String, request: Life.Request },
    up: { key: Schema.String, life: Schema.Int },
    exited: { key: Schema.String, life: Schema.Int, reason: Life.Reason, last: Schema.Boolean, handled: Schema.Int },
    drained: { key: Schema.String }
  },
  events: {
    told: { to: Schema.String, input: Schema.String, payload: Schema.Json },
    accepted: { key: Schema.String },
    ready: { key: Schema.String, pid: Schema.String },
    ended: { key: Schema.String, reason: Life.Reason },
    refused: { name: Schema.String, why: Schema.Literals(["taken", "not_child"]) }
  }
})

/** @internal What the installed programs listen to. */
export class Installed extends Context.Service<Installed, {
  readonly hears: (program: string, input: string) => boolean
}>()("@kalfa/tree/Table/Installed") {}

const keys = State.make("keys", { schema: Schema.Array(Schema.String), defaultValue: () => [] })
const serial = Sequence.make("processes")
const names = Names.make("names")
const entry = State.family((key: string) =>
  State.make(`entry/${key}`, { schema: Schema.NullOr(Entry), defaultValue: () => null })
)
/** How the last life under a name ended, for a monitor or a link that was asked for just before. */
const lastEnd = State.family((name: string) =>
  State.make(`end/${name}`, {
    schema: Schema.NullOr(Schema.Struct({ pid: Schema.String, reason: Life.Reason, progressed: Schema.Boolean })),
    defaultValue: () => null
  })
)

/** @internal Every process on record, in the order they were started. */
export const entries = Effect.flatMap(State.get(keys), (all) =>
  Effect.map(Effect.forEach(all, (key) => State.get(entry(key))), (found) => found.filter((entry) => entry !== null)))

/** @internal */
export const find = (by: { readonly name: string } | { readonly key: string }) =>
  Effect.gen(function*() {
    const key = "key" in by ? by.key : Option.getOrElse(yield* names.whereis(by.name), () => "")
    const found = yield* State.get(entry(key))
    return Option.fromNullishOr(found?.status === "ended" ? null : found)
  })

const byPid = (pid: string) =>
  Effect.map(State.get(entry(pid.slice(0, pid.lastIndexOf(".")))), (found) =>
    found !== null && pidOf(found) === pid && (found.status === "live" || found.status === "starting") ? found : undefined)

/** The life under a name that a caller could not see at its call. */
const starting = (found: Entry | undefined) =>
  found === undefined || found.status === "down" ? undefined : pidOf(found)

const save = (next: Entry) => State.set(entry(next.key), next)

const tell = (to: string, input: string, payload: unknown) =>
  Table.emit("told", { to, input, payload: payload as Schema.Json })

type End = { readonly pid?: string; readonly reason: Life.Reason; readonly progressed: boolean }
const nobody: End = { reason: { _tag: "noproc" }, progressed: false }

const tellDown = (watch: { readonly ref: string; readonly input: string; readonly watcher: string }, name: string, end: End) =>
  tell(watch.watcher, watch.input, { ref: watch.ref, process: name, ...end })

/** Asks the host to end a life. The first reason stands, and a kill makes a gentle stop a hard one. */
const halt = Effect.fnUntraced(function*(found: Entry, reason: Life.Reason, kill: boolean) {
  const stop = found.stop === undefined ? { reason, kill } : { reason: found.stop.reason, kill: found.stop.kill || kill }
  yield* save({ ...found, stop })
})

export const TableLayer: Layer.Layer<Program.Implementation<"table">, never, Installed> = Table.toLayer(
  Effect.gen(function*() {
    const installed = yield* Installed

    /** An end reaches a linked life: it hears of it, or it ends with the same reason. */
    const land = Effect.fnUntraced(function*(pid: string, from: string, reason: Life.Reason) {
      const found = yield* byPid(pid)
      if (found === undefined) return
      if (installed.hears(found.program, "exit")) return yield* tell(found.key, "exit", { pid: from, reason })
      if (reason._tag !== "normal") yield* halt(found, reason, true)
    })

    /** The end of a process for good: its name is free, and the children it holds end after it, last first. */
    const bury = Effect.fnUntraced(function*(found: Entry): Generator<any, void, any> {
      yield* names.release(found.name, found.key)
      yield* save({ ...found, status: "ended" })
      yield* Table.emit("ended", { key: found.key, reason: (yield* State.get(lastEnd(found.name)))?.reason ?? nobody.reason })
      yield* windDown(found.key)
      const parent = yield* State.get(entry(found.parent))
      if (found.parent !== app && (parent === null || parent.status === "ended")) yield* windDown(found.parent)
    }) as (found: Entry) => Effect.Effect<void, never, any>

    const windDown = Effect.fnUntraced(function*(parent: string) {
      const last = (yield* entries).findLast((child) => child.parent === parent && child.held && child.status !== "ended")
      if (last === undefined) return
      yield* last.status === "down" ? bury(last) : halt(last, { _tag: "shutdown" }, false)
    })

    const asked = Effect.fnUntraced(function*({ from, request }: { from: string; request: Life.Request }) {
      const name = request._tag === "send" && "name" in request.to ? request.to.name : "name" in request ? request.name : undefined
      const child = name !== undefined ? Option.getOrUndefined(yield* find({ name })) : undefined
      const mine = child !== undefined && child.parent === from
      switch (request._tag) {
        case "start": {
          const { _tag, link, name, watch, ...rest } = request
          const key = `${name}#${yield* Sequence.next(serial)}`
          if (Option.isSome(yield* names.claim(name, key))) {
            yield* Table.emit("refused", { name, why: "taken" })
            if (watch !== undefined) yield* tellDown({ ...watch, watcher: from }, name, nobody)
            return
          }
          const next: Entry = { ...rest, key, name, parent: from, life: 1, status: "starting", handled: 0 }
          yield* State.update(keys, (all) => [...all, key])
          yield* save(next)
          if (watch !== undefined) yield* Monitor.add(pidOf(next), { ...watch, watcher: from })
          const parent = yield* State.get(entry(from))
          if (link && parent !== null) yield* Link.tie(pidOf(parent), pidOf(next))
          return yield* Table.emit("accepted", { key })
        }
        case "restart": {
          if (!mine || child.status !== "down") {
            return request.watch && (yield* tellDown({ ...request.watch, watcher: from }, request.name, nobody))
          }
          const next: Entry = { ...child, life: child.life + 1, status: "starting" }
          yield* save(next)
          return request.watch && (yield* Monitor.add(pidOf(next), { ...request.watch, watcher: from }))
        }
        case "release":
          return mine && child.status === "down" ? yield* bury(child) : undefined
        case "stop":
          if (!mine && from !== app) return yield* Table.emit("refused", { name: request.name, why: "not_child" })
          if (child === undefined) return yield* Table.emit("refused", { name: request.name, why: "not_child" })
          return yield* child.status === "down" ? bury(child) : halt(child, { _tag: "shutdown" }, false)
        case "monitor": {
          const watch = { ref: request.ref, input: request.input, watcher: from }
          const pid = request.pid ?? starting(child)
          if (pid !== undefined && (yield* byPid(pid))) return yield* Monitor.add(pid, watch)
          const end = yield* State.get(lastEnd(request.name))
          return yield* tellDown(watch, request.name, request.pid !== undefined && end?.pid === request.pid ? end : nobody)
        }
        case "demonitor":
          return yield* Monitor.remove(from, request.ref)
        case "link": {
          if ((yield* byPid(request.self)) === undefined) return
          const pid = request.pid ?? starting(child)
          if (pid === undefined) return
          if (yield* byPid(pid)) return yield* Link.tie(request.self, pid)
          const end = yield* State.get(lastEnd(request.name))
          return yield* land(request.self, pid, end?.pid === pid ? end.reason : { _tag: "noproc" })
        }
        case "unlink":
          return yield* Link.untie(request.self, request.pid)
        case "signal": {
          const found = yield* byPid(request.pid)
          if (found === undefined) return
          if (request.signal === "kill") return yield* halt(found, { _tag: "killed" }, true)
          if (!installed.hears(found.program, "exit")) return yield* halt(found, { _tag: "shutdown" }, true)
          const sender = yield* State.get(entry(from))
          return yield* tell(found.key, "exit", {
            ...(sender === null ? {} : { pid: pidOf(sender) }),
            reason: { _tag: "shutdown" }
          })
        }
        case "end": {
          const self = yield* State.get(entry(from))
          return self === null ? undefined : yield* halt(self, request.reason, true)
        }
        // The host carries a message to a key itself. This one goes to a child that its sender had only asked for.
        case "send":
          return child !== undefined && (yield* tell(child.key, request.input, request.payload))
      }
    })

    return Table.of({
      asked,
      up: Effect.fnUntraced(function*({ key, life }) {
        const found = yield* State.get(entry(key))
        if (found?.life === life && found.status === "starting") {
          yield* save({ ...found, status: "live" })
          yield* Table.emit("ready", { key, pid: pidOf(found) })
          if (found.ready !== undefined) yield* tell(found.parent, found.ready, { process: found.name, pid: pidOf(found) })
        }
      }),
      // The whole of an end is this one step.
      exited: Effect.fnUntraced(function*({ handled, key, last, life, reason: told }) {
        const found = yield* State.get(entry(key))
        if (found === null || found.life !== life || found.status === "down" || found.status === "ended") return
        const pid = pidOf(found)
        const { stop, ...rest } = found
        // A process that failed itself gave its reason in its last step.
        const end = { pid, reason: last && stop !== undefined ? stop.reason : told, progressed: handled > found.handled }
        yield* State.set(lastEnd(found.name), end)
        const over: Entry = { ...rest, handled, status: "down" }
        yield* save(over)
        for (const watch of yield* Monitor.takeAll(pid)) yield* tellDown(watch, found.name, end)
        for (const other of yield* Link.takeAll(pid)) yield* land(other, pid, end.reason)
        if (!found.held || last || stop !== undefined) yield* bury((yield* State.get(entry(key)))!)
      }),
      drained: Effect.fnUntraced(function*({ key }) {
        yield* Names.forget(entry(key))
        yield* State.update(keys, (all) => all.filter((other) => other !== key))
      })
    })
  })
) as never
