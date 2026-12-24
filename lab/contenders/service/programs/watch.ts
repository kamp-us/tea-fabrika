import { Context, type Duration, Effect, Schema } from "effect";

import { Program, State, Step } from "../kernel/index.ts";
import * as Every from "../lib/Every.ts";

export const Change = Schema.Struct({ path: Schema.NonEmptyString, change: Schema.NonEmptyString });
export type Change = typeof Change.Type;

/** What Watch asks its host: the changed files of one folder. The lab has a test host. It is never the real Git. */
export class Worktree extends Context.Service<
  Worktree,
  { readonly changes: (folder: string) => Effect.Effect<ReadonlyArray<Change>> }
>()("lab/service/Worktree") {}

/** The last change told of each path: one state per path, made where it is used. */
export const told = State.family("watch/told", { schema: Schema.String, defaultValue: () => "" });

export const Watch = Program.make("watch", {
  inputs: { scan: Schema.Struct({}) },
  events: { scanned: Schema.Struct({ changes: Schema.Array(Change) }), changed: Change },
});

/** Scans, and says `changed` once for each change it has not told yet. */
const tell = (folder: string) =>
  Effect.gen(function* () {
    for (const { path, change } of yield* Worktree.use((host) => host.changes(folder))) {
      if ((yield* told(path)) === change) continue;
      yield* told(path).set(change);
      yield* Watch.say("changed", { path, change });
    }
  });

export const WatchLive = (folder: string, every: Duration.Input) =>
  Program.implement(Watch, {
    inputs: {
      scan: Effect.fnUntraced(function* () {
        const host = yield* Worktree;
        // The host's answer is recorded once for this input. A step that runs again after a crash reads it back.
        const changes = yield* Step.once("scan", Schema.Array(Change), host.changes(folder));
        yield* Watch.say("scanned", { changes });
      }),
    },
    background: Every.make("watch/every", every, tell(folder)).fiber,
  });
