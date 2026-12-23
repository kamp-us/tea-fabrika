// A person's yes to one exact commit. The line that starts it is all it ever hears: it has no other input, so no message, connection or answer
// can become a yes. Its host judges who typed that line, and this file only says what came of it.
import { Process, Program, State } from "@kalfa/program";

const { Schema } = Program;
const Commit = Program.CommitId;
const Positive = Schema.Int.check(Schema.isGreaterThan(0));
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const args = {
  /** Seven characters are enough to look. A yes needs all 40, since others can make a commit that starts with the same few. */
  commit: Schema.String.check(Schema.isPattern(/^[0-9a-f]{7,40}$/u)),
  yes: Schema.optionalKey(Schema.Literal(true)),
};
const place = { commit: Commit, patchSet: Positive, change: Positive };

/** What a room shows of a commit, but for the two lines that a person copies whole. */
const short = (commit: string) => commit.slice(0, 7);
const placed = ({
  commit,
  patchSet,
  change,
}: { [K in keyof typeof place]: (typeof place)[K]["Type"] }) =>
  `${short(commit)}, patch set ${patchSet} of change ${change}`;
const notice = (text: string) => ({ _tag: "notice", text }) as const;
/** The reasons the host gives, as a room shows them. Any other could hold private text, so it is not shown. */
const reasons = new Map([
  ["untyped", "a person must type this line in a room, from their own laptop"],
  ["account", "this project lists no code host account for you"],
  ["denied", "you may no longer use this room"],
  ["short", "give all 40 characters of the commit"],
  ["none", "no open change has this commit as its newest"],
  ["many", "more than one open change ends at this commit"],
  ["unclear", "more than one commit starts with these characters"],
  [
    "unavailable",
    "the code host did not answer. Nothing is known to be saved, so type the line again.",
  ],
]);

const Looked = Schema.Struct({
  ...place,
  target: Schema.NonEmptyString,
  /** What the change does since it left its target. Null when the two have not exactly one last commit in common. */
  patch: Schema.NullOr(Schema.Struct({ base: Commit, changed: Count, ci: Count })),
  checks: Schema.Struct({ passed: Count, failed: Count, waiting: Count, none: Count }),
});
const filesOf = (patch: typeof Looked.Type.patch) => {
  if (!patch) return "the changed files are not known";
  const { changed, ci } = patch;
  return `${changed} ${changed === 1 ? "file" : "files"}, ${ci || "none"} ${ci > 1 ? "are" : "is"} CI`;
};
const checksOf = ({ passed, failed, waiting, none }: typeof Looked.Type.checks) =>
  Object.entries({ passed, failed, waiting, "without a result": none })
    .flatMap(([state, count]) => (count ? [`${count} ${state}`] : []))
    .join(", ") || "none";

const events = {
  // A row is one line of text, so a look is up to three of them. They come from one step: a room gets all or none.
  looked: Program.say(Looked, (look) =>
    notice(
      [
        "not approved yet",
        `${placed(look)}, into ${look.target}`,
        filesOf(look.patch),
        "checks: " + checksOf(look.checks),
      ].join(" · "),
    ),
  ),
  patch: Program.say(Schema.Struct({ base: Commit, commit: Commit }), ({ base, commit }) =>
    notice(`read it: git diff ${base} ${commit}`),
  ),
  next: Program.say(Schema.Struct({ commit: Commit }), ({ commit }) =>
    notice(`then type: approve --commit ${commit} --yes`),
  ),
  approved: Program.say(
    Schema.Struct({ ...place, account: Schema.NonEmptyString }),
    ({ account, ...at }) => notice(`approved ${placed(at)}, as ${account}`),
  ),
  refused: Program.say(Schema.Struct({ why: Schema.NonEmptyString }), ({ why }) => ({
    _tag: "step",
    result: "failed",
    text: "failed to approve: " + (reasons.get(why) ?? "the reason is not shown here"),
  })),
};
const Answer = Schema.TaggedUnion({
  looked: events.looked.fields,
  approved: events.approved.fields,
  refused: events.refused.fields,
});

export const approve = {
  role: "codehost",
  path: [],
  operation: "approve",
  version: "1",
  events: {},
  input: Schema.Struct({ args: Schema.Struct(args), id: Program.DeliveryId }),
  answer: Answer,
} as const;
/**
 * The host takes the commit and `yes` from this input. Who typed the line it takes from the saved start that `id` names, and it answers
 * only the `approve` process itself, so another caller gains nothing by filling this in.
 */
export class Approvals extends Program.Service<Approvals, Program.Provider<typeof approve>>()(
  "@kalfa/fabrika/Approvals",
) {}

const answer = Schema.NullOr(Answer);
const latest = State.make("latest", { schema: answer, defaultValue: () => null });
export const declaration = Program.make("approve", {
  args,
  events,
  outputs: { answer },
  startup: { actions: [] },
  inputs: {
    "@wake": Schema.Record(Schema.String, Schema.Never).annotate({ actions: ["approve"] }),
  },
  needs: [{ service: Approvals, contract: approve }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    "@wake": (_, { args }) =>
      Program.gen(function* () {
        const { id } = yield* Program.Step;
        const said = yield* (yield* Approvals).call({ args, id });
        yield* latest.set(said);
        yield* Answer.match(said, {
          looked: ({ _tag, ...look }) =>
            Program.gen(function* () {
              const { commit, patch } = look;
              yield* Program.emit(declaration, "looked", look);
              if (patch) yield* Program.emit(declaration, "patch", { base: patch.base, commit });
              yield* Program.emit(declaration, "next", { commit });
            }),
          approved: ({ _tag, ...at }) => Program.emit(declaration, "approved", at),
          refused: ({ why }) => Program.emit(declaration, "refused", { why }),
        });
        // One line is one answer. No event here can be the final one, since a look has several.
        yield* Process.finish;
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});
