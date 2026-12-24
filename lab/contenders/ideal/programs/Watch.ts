import { Clock, Context, Duration, type Effect, Schema } from "effect";
import { Program, State } from "../kalfa/index.ts";

export class Change extends Schema.Class<Change>("Change")({
  path: Schema.NonEmptyString,
  change: Schema.NonEmptyString,
}) {}
export class WorktreeError extends Schema.TaggedError<WorktreeError>()("WorktreeError", { message: Schema.String }) {}

/** The host capability: which files of one folder changed. A plain service, so the need shows in the program's type. */
export class Worktree extends Context.Service<
  Worktree,
  { readonly changes: (folder: string) => Effect.Effect<ReadonlyArray<Change>, WorktreeError> }
>()("lab/ideal/Worktree") {}

export class Scanned extends Schema.TaggedClass<Scanned>()("scanned", { changes: Schema.Array(Change) }) {}
export class Changed extends Schema.TaggedClass<Changed>()("changed", Change.fields) {}

/** The last change told of each path. */
const told = State.make("watch/told", { schema: Schema.Record(Schema.String, Schema.String), initial: {} });
/** When the next scan is due, in milliseconds since the epoch. */
const dueAt = State.make("watch/due-at", { schema: Schema.Number, initial: 0 });

const Nothing = Schema.Struct({});

/** Looks for changed files in one folder: when asked (`scan`), and by itself when `poll` is sent every so often. */
export const make = (options: { readonly folder: string; readonly every: Duration.Duration }) =>
  Program.make("watch", {
    scan: Program.input({ payload: Nothing, says: [Scanned], description: "Look once." }, function* () {
      const worktree = yield* Worktree;
      return new Scanned({ changes: yield* worktree.changes(options.folder) });
    }),
    poll: Program.input(
      { payload: Nothing, says: [Changed], description: "Look if a look is due. Safe to send as often as you like." },
      function* () {
        const now = yield* Clock.currentTimeMillis;
        if (now < (yield* State.get(dueAt))) return [];
        const worktree = yield* Worktree;
        const changes = yield* worktree.changes(options.folder);
        const before = yield* State.get(told);
        yield* State.set(told, Object.fromEntries(changes.map((each) => [each.path, each.change])));
        yield* State.set(dueAt, now + Duration.toMillis(options.every));
        return changes.filter((each) => before[each.path] !== each.change).map((each) => new Changed(each));
      },
    ),
  });
