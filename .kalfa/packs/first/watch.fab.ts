import { Program, State } from "@kalfa/program";

const { Schema } = Program;
const Commit = Schema.NonEmptyString;
/** The two commits that a scan compared, the older one first. */
const Range = Schema.Struct({ from: Commit, to: Commit });
/**
 * Names the files that differ between two commits of the project's own repository: never what is in them, and nothing of another folder. With
 * `last`, it compares from where the last scan ended, and when no commit came since then it answers for the same two commits again.
 */
export const scan = {
  role: "commits",
  operation: "changes",
  path: [],
  version: "1",
  input: Schema.Struct({ branch: Schema.NonEmptyString, last: Schema.optionalKey(Range) }),
  answer: Schema.Union([
    Schema.TaggedStruct("compared", { range: Range, paths: Schema.Array(Schema.NonEmptyString) }),
    Schema.TaggedStruct("refused", { reason: Schema.NonEmptyString }),
  ]),
  events: {},
} as const;
export class Commits extends Program.Service<Commits, Program.Provider<typeof scan>>()(
  "@kalfa/first/Commits",
) {}

/** The most files that one scan tells, so a large change can not fill the room. */
const most = 20;
const seen = State.make("seen", { schema: Schema.NullOr(Range), defaultValue: () => null });

const say = (text: string) => ({ _tag: "notice" as const, text });
const events = {
  changed: Program.say(Schema.Struct({ path: Schema.NonEmptyString, change: Commit }), (told) =>
    say(`${told.path} changed, as of commit ${told.change.slice(0, 7)}`),
  ),
  unchanged: Program.say(Schema.Struct({ change: Commit }), ({ change }) =>
    say(`no file changed, as of commit ${change.slice(0, 7)}`),
  ),
  began: Program.say(Schema.Struct({ change: Commit }), ({ change }) =>
    say(`starts from commit ${change.slice(0, 7)}. The next scan tells what changed after it`),
  ),
  tooMany: Program.say(Schema.Struct({ files: Schema.Int }), ({ files }) =>
    say(`${files} files changed. One scan tells at most ${most}, so it told none`),
  ),
  refused: Program.say(Schema.Struct({ reason: Schema.NonEmptyString }), ({ reason }) =>
    say(reason),
  ),
};
/** Tells which files the newest commits changed, only when a person asks. */
export const declaration = Program.make("watch", {
  args: { branch: Schema.NonEmptyString },
  events,
  outputs: {},
  startup: { actions: [] },
  inputs: {
    scan: Schema.Struct({}).annotate({ actions: ["changes"], description: "Look once." }),
  },
  needs: [{ service: Commits, contract: scan }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    scan: (_, { args }) =>
      Program.gen(function* () {
        const last = yield* seen;
        const found = yield* (yield* Commits).call({
          branch: args.branch,
          ...(last && { last }),
        });
        if (found._tag === "refused")
          return yield* Program.emit(declaration, "refused", { reason: found.reason });
        const { range, paths } = found;
        yield* seen.set(range);
        if (range.from === range.to)
          return yield* Program.emit(declaration, "began", { change: range.to });
        if (paths.length === 0)
          return yield* Program.emit(declaration, "unchanged", { change: range.to });
        if (paths.length > most)
          return yield* Program.emit(declaration, "tooMany", { files: paths.length });
        for (const path of paths)
          yield* Program.emit(declaration, "changed", { path, change: range.to });
      }),
  },
});
