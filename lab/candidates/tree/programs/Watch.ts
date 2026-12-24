import { Context, Effect, Schema } from "effect"
import { Program, State, Step } from "../kalfa/index.ts"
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

/** Tells each new change in one folder, by itself every five minutes and when asked. */
export const Watch = Program.make("watch", {
  args: { folder: Schema.NonEmptyString },
  inputs: {
    scan: Schema.Struct({}).annotate({ description: "Look once, and say everything that differs." })
  },
  events: {
    scanned: { changes: Schema.Array(Change) },
    changed: Change
  },
  error: WorktreeError
})

/** The last change told of each path. */
const told = State.family((path: string) =>
  State.make(`told/${path}`, { schema: Schema.String, defaultValue: () => "" })
)

const tell = Effect.fnUntraced(function*({ change, path }: Change) {
  if ((yield* State.get(told(path))) === change) return
  yield* State.set(told(path), change)
  yield* Watch.emit("changed", { path, change })
})

export const WatchLayer = Watch.toLayer(Effect.gen(function*() {
  const worktree = yield* Worktree
  const { folder } = yield* Watch.args

  yield* Every.make("scan", "5 minutes", Effect.gen(function*() {
    const changes = yield* worktree.changes(folder)
    yield* Step.run(Effect.forEach(changes, tell, { discard: true }))
  }))

  return Watch.of({
    scan: Effect.fnUntraced(function*() {
      yield* Watch.emit("scanned", { changes: yield* worktree.changes(folder) })
    })
  })
}))
