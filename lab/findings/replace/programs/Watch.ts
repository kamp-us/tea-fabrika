/** Looks for local Git changes only when asked. No timer. The project gives the look, as for the joined kernel's Watch. */
import { Effect, Schema } from "effect";

import { Command, Program } from "../../../candidates/joined/kalfa/index.ts";
import { Change, Worktree, WorktreeError } from "../../../candidates/joined/programs/Watch.ts";

export { Change, Worktree };

export const Watch = Program.make("watch", {
  args: { folder: Schema.NonEmptyString },
  inputs: { scan: {} },
  events: { scanned: { changes: Schema.Array(Change) }, failed: { message: Schema.String } },
});

export const WatchLayer = Watch.toLayer(
  Effect.gen(function* () {
    const { folder } = yield* Watch.args;
    const scan = yield* Command.make("scan", {
      payload: {},
      success: Schema.Array(Change),
      error: WorktreeError,
      run: () => Worktree.use((worktree) => worktree.changes(folder)),
      onSuccess: (changes) => Watch.emit("scanned", { changes }),
      onFailure: ({ message }) => Watch.emit("failed", { message }),
    });
    return Watch.of({ scan: () => Command.request(scan, {}) });
  }),
);
