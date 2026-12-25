import { Context, Effect, Schema } from "effect"
import { Command, Program, State } from "../kalfa/index.ts"
import * as Every from "../lib/Every.ts"

export const Change = Schema.Struct({ path: Schema.NonEmptyString, change: Schema.NonEmptyString })
export type Change = typeof Change.Type

export class WorktreeError extends Schema.TaggedError<WorktreeError>()("WorktreeError", {
  message: Schema.String
}) {}

/** What Watch asks its host: which files of a folder changed. */
export class Worktree extends Context.Service<Worktree, {
  readonly changes: (folder: string) => Effect.Effect<ReadonlyArray<Change>, WorktreeError>
}>()("@kalfa/watch/Worktree") {}

/** Tells each new change in one folder, by itself every five minutes, and all of them when asked. */
export const Watch = Program.make("watch", {
  args: { folder: Schema.NonEmptyString },
  inputs: {
    scan: Schema.Struct({}).annotate({ description: "Look once, and say everything that differs." })
  },
  events: {
    scanned: { changes: Schema.Array(Change) },
    changed: Change,
    failed: { message: Schema.String }
  }
})

export const WatchLayer = Watch.toLayer(Effect.gen(function*() {
  const { folder } = yield* Watch.args
  const changes = Worktree.use((worktree) => worktree.changes(folder))
  /** The last change told of each path. */
  const told = yield* State.family("told", { schema: Schema.String, defaultValue: () => "" })

  const scan = yield* Command.make("scan", {
    payload: {},
    success: Schema.Array(Change),
    error: WorktreeError,
    run: () => changes,
    onSuccess: (changes) => Watch.emit("scanned", { changes }),
    onFailure: ({ message }) => Watch.emit("failed", { message })
  })
  const tell = Effect.fnUntraced(function*({ change, path }: Change) {
    if ((yield* State.get(told(path))) === change) return
    yield* State.set(told(path), change)
    yield* Watch.emit("changed", { path, change })
  })
  yield* Every.look("look", {
    every: "5 minutes",
    success: Schema.Array(Change),
    run: changes,
    onChange: Effect.forEach(tell, { discard: true })
  })

  return Watch.of({
    scan: () => Command.request(scan, {})
  })
}))
