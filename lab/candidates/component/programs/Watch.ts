import { Context, Effect, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Step } from "../kalfa/index.ts"
import * as Every from "../lib/Every.ts"

export const Change = Schema.Struct({ path: Schema.NonEmptyString, change: Schema.NonEmptyString })
export class WorktreeError extends Schema.TaggedError<WorktreeError>()("WorktreeError", { message: Schema.String }) {}

/** The host capability: which files of one folder changed. */
export class Worktree extends Context.Service<Worktree, {
  readonly changes: (folder: string) => Effect.Effect<ReadonlyArray<typeof Change.Type>, WorktreeError>
}>()("lab/component/Worktree") {}

const Why = Schema.Literals(["scan", "poll"])
export const Message = UiSchema.TaggedEnum({
  scan: {},
  poll: {},
  looked: { why: Why, changes: Schema.Array(Change) },
  couldNotLook: { why: Why, reason: Schema.String }
})
export const Events = UiSchema.TaggedEnum({
  scanned: { changes: Schema.Array(Change) },
  changed: { path: Schema.String, change: Schema.String },
  failed: { reason: Schema.String }
})

/** Asks the host. `update` returns it as data, and the answer comes back as a message. */
export class Look extends Command.Service<Look>()("Watch/Look", { args: { folder: Schema.String, why: Why }, success: Message, mode: "queue" }) {
  static readonly layer = this.toLayer(Effect.map(Worktree, (worktree) => ({ folder, why }) =>
    Effect.match(worktree.changes(folder), {
      onSuccess: (changes) => Message.looked({ why, changes }),
      onFailure: (error) => Message.couldNotLook({ why, reason: error.message })
    })))
}

/** Looks for changed files in one folder: when asked, and by itself every so often. */
export const Watch = Component.define({
  name: "Watch",
  props: Schema.Struct({ folder: Schema.String, everyMillis: Schema.Number }),
  model: Schema.Struct({ told: Schema.Record(Schema.String, Schema.String), next: Every.Every }),
  message: Message,
  events: Events,
  reads: { step: Step },
  // What others may read, and the messages they may send. `looked` is only for its own Command.
  shares: { value: ({ model }) => model.told, receives: ["scan", "poll"] }
}).make({
  init: () => ({ told: {}, next: Every.start }),
  update: {
    scan: ($) => $.run(Look.make({ folder: $.props.folder, why: "scan" })),
    poll: ($) => $.evolve({ next: Every.again($.reads.step.at, $.props.everyMillis) }).run(Look.make({ folder: $.props.folder, why: "poll" })),
    looked: ($, { changes, why }) => {
      if (why === "scan") return $.emit(Events.scanned({ changes }))
      const news = changes.filter(({ change, path }) => $.model.told[path] !== change)
      return $.evolve({ told: (told) => ({ ...told, ...Object.fromEntries(news.map(({ change, path }) => [path, change])) }) })
        .emit(...news.map((each) => Events.changed(each)))
    },
    // A poll that failed is made again when the next one is due.
    couldNotLook: ($, { reason, why }) => why === "scan" ? $.emit(Events.failed({ reason })) : $.model
  },
  subscriptions: ({ model }) => [Every.subscription("poll", model.next, Message.poll())]
})
