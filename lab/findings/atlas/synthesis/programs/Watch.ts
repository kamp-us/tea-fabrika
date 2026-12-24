import { Clock, Context, Duration, type Effect, Schema } from "effect";
import { Program, State, Step } from "../kalfa/index.ts";

export class Change extends Schema.Class<Change>("Change")({ path: Schema.NonEmptyString, change: Schema.NonEmptyString }) {}

/** The host capability: which files of one folder changed. A plain service, so the need shows in the program's type. */
export class Worktree extends Context.Service<Worktree, { readonly changes: (folder: string) => Effect.Effect<ReadonlyArray<Change>> }>()(
  "lab/atlas/Worktree",
) {}

export class Scanned extends Schema.TaggedClass<Scanned>()("scanned", { changes: Schema.Array(Change) }) {}
export class Changed extends Schema.TaggedClass<Changed>()("changed", Change.fields) {}

/** The last change told of each path. */
const told = State.family("told", { schema: Schema.String, defaultValue: () => "" });
/** When the next scan is due, in milliseconds since the epoch. It only goes forward, so no undo stops the timer. */
const dueAt = State.make("due-at", { schema: Schema.Number, defaultValue: () => 0, forwardOnly: true });

/** Looks for changed files in one folder: when asked (`scan`), and by itself when `poll` is sent every so often. */
export const make = (options: { readonly folder: string; readonly every: Duration.Duration }) => {
  const look = Worktree.use((worktree) => worktree.changes(options.folder)).pipe(Step.once("changes", Schema.Array(Change)));
  return Program.make("watch", {
    states: [told, dueAt],
    inputs: {
      scan: Program.input({ payload: {}, says: [Scanned], description: "Look once." }, function* () {
        yield* Program.say(new Scanned({ changes: yield* look }));
      }),
      poll: Program.input({ payload: {}, says: [Changed], description: "Look if a look is due. Safe to send often." }, function* () {
        const now = yield* Clock.currentTimeMillis;
        if (now < (yield* State.get(dueAt))) return;
        for (const each of yield* look) {
          if ((yield* State.get(told(each.path))) === each.change) continue;
          yield* State.set(told(each.path), each.change);
          yield* Program.say(new Changed(each));
        }
        yield* State.set(dueAt, now + Duration.toMillis(options.every));
      }),
    },
  });
};
