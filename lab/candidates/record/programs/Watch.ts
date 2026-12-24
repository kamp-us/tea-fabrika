import { Context, type Duration, Effect, Schema } from "effect";
import * as Every from "../lib/Every.ts";
import { Command, Program } from "../program/index.ts";
import { State } from "../state/index.ts";

export class Change extends Schema.Class<Change>("Change")({
  path: Schema.NonEmptyString,
  change: Schema.NonEmptyString,
}) {}
export class WorktreeError extends Schema.TaggedError<WorktreeError>()("WorktreeError", { message: Schema.String }) {}

/** What Watch asks its host: which files of a folder changed. */
export class Worktree extends Context.Service<
  Worktree,
  { readonly changes: (folder: string) => Effect.Effect<ReadonlyArray<Change>, WorktreeError> }
>()("lab/record/Worktree") {}

export class Scanned extends Schema.TaggedClass<Scanned>()("scanned", { changes: Schema.Array(Change) }) {}
export class Changed extends Schema.TaggedClass<Changed>()("changed", Change.fields) {}
export class Failed extends Schema.TaggedClass<Failed>()("failed", { message: Schema.String }) {}

/** Tells each new change in one folder, by itself every so often, and all of them when asked. */
export const Watch = Program.make("watch", {
  inputs: { scan: {}, poll: {} },
  events: [Scanned, Changed, Failed],
});

/** The last change told of each path. */
const told = State.family("told", { schema: Schema.String }).annotate(State.ForwardOnly, true);

export const WatchLive = (options: { readonly folder: string; readonly every: Duration.Input }) => {
  const look = Command.make("look", {
    payload: { tell: Schema.Literals(["all", "new"]) },
    success: Schema.Array(Change),
    error: WorktreeError,
    run: () => Worktree.use((worktree) => worktree.changes(options.folder)),
    onSuccess: Effect.fnUntraced(function* (changes, { tell }) {
      if (tell === "all") return new Scanned({ changes });
      const news: Array<Changed> = [];
      for (const { change, path } of changes) {
        if ((yield* State.get(told(path))) === change) continue;
        yield* State.set(told(path), change);
        news.push(new Changed({ path, change }));
      }
      return news;
    }),
    onFailure: ({ message }) => Effect.succeed(new Failed({ message })),
  });
  const poll = Effect.as(Command.request(look, { tell: "new" }), []);

  return Program.implement(Watch, {
    uses: [told, look, Every.make("poll", options.every, poll)],
    handlers: {
      scan: () => Effect.as(Command.request(look, { tell: "all" }), []),
      poll: () => poll,
    },
  });
};
