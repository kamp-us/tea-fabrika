// The review of one commit. `check` asks the host for a verdict, which may cost a paid turn, and the answer comes back later as `@reviewed`.
// A host that has no answer yet sends nothing. After a restart the same request goes to it again, under the same id and token.
import { Program, Tool } from "@kalfa/program";

import { CommitId as Commit } from "./checks.ts";

const { Schema } = Program;
const Words = Program.NonBlankString;
const CommitBody = Schema.Struct({ commit: Commit });
const args = { by: Program.ActorName, reviewMaxAge: Schema.Duration };

/** The first seven characters of a commit: all of it that a room shows. */
const short = (commit: string) => commit.slice(0, 7);

/** Each way a review ends without a verdict, with its words for the caller and for the room. */
const reasons = {
  author: "the reviewer worked on this ticket's code, so another agent has to review it",
  unknown: "could not tell who wrote this change",
  agent: "the reviewer is no longer here",
  ticket: "a review needs exactly one ticket reserved for this work",
  plan: "the ticket has no plan that fits",
  newer: "a newer commit is on this change",
  closed: "this commit is not on an open change of this ticket",
  build: "this commit has no passing build",
  large: "the change is too large, or has a file that cannot be read as text",
  asker: "the person who asked may not use this agent here. Ask someone who may",
  payer:
    "nobody pays for this agent here. Its owner is not in this project, or may not use this room",
  start: "the agent could not start. Look at its computer, then run review again",
  cut: "the reviewer's turn was cut off",
  stopped: "the reviewer stopped before it was done",
  unclear: "the reviewer's answer was not in the asked form, so nothing was judged",
  changed: "the ticket, plan or required jobs changed during the review",
  unpublished: "the verdict could not be published",
  no_planner_brief:
    "the planner's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/planner.md, build kalfa again, restart the project, then start this job again.",
  no_builder_brief:
    "the builder's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/builder.md, build kalfa again, restart the project, then start this job again.",
  no_reviewer_brief:
    "the reviewer's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/reviewer.md, build kalfa again, restart the project, then start this job again.",
};
const known = new Set(Object.values(reasons));

const counted = (notes: number) => notes + (notes === 1 ? " note" : " notes");
/** All notes as one text, since a script hands them on as text. Its first line is their number, which is all of it that a room shows. */
const Notes = Schema.String.check(
  Schema.isPattern(/^(?:1 note|(?:[2-9]|[1-9]\d+) notes)\n\n## Note\n\n/u),
);
const joined = (notes: readonly string[]) =>
  [counted(notes.length), ...notes.map((note) => "## Note\n\n" + note)].join("\n\n");

const events = {
  approved: Program.say(CommitBody, ({ commit }) => ({
    _tag: "notice",
    text: "approved " + short(commit),
  })),
  changes: Program.say(
    Schema.Struct({ ...CommitBody.fields, notes: Notes }),
    ({ commit, notes }) => ({
      _tag: "notice",
      text: "asked for changes on " + short(commit) + ": " + notes.split("\n", 1)[0],
    }),
  ),
  stuck: Program.say(Schema.Struct({ why: Words }), ({ why }) => ({
    _tag: "notice",
    // Any other text could be private.
    text: "stuck: " + (known.has(why) ? why : "the reason is not shown here"),
  })),
};

/** Who asked, which agent reviews, and how old a look may be. The host finds the request it saved by `id`, and holds the commit against it. */
const Reviewing = Schema.Struct({
  id: Program.DeliveryId,
  metadata: Program.Metadata,
  args: Schema.Struct(args),
  commit: Commit,
});
/** How a review ended. A turn that still runs, or a read that does not answer, is no ending: the host looks again and pays nothing. */
const Reviewed = Schema.TaggedUnion({
  approved: { commit: Commit },
  changes: { commit: Commit, notes: Schema.NonEmptyArray(Words) },
  stuck: {
    why: Schema.Literals([
      "author",
      "unknown",
      "agent",
      "ticket",
      "plan",
      "newer",
      "closed",
      "build",
      "large",
      "asker",
      "payer",
      "start",
      "cut",
      "stopped",
      "unclear",
      "changed",
      "unpublished",
      "no_planner_brief",
      "no_builder_brief",
      "no_reviewer_brief",
    ]),
  },
});
export const reviewed: Tool.Deferred<
  "review.check",
  typeof Reviewing,
  typeof Reviewed,
  typeof Schema.Never,
  Review
> = Tool.deferred("review.check", {
  parameters: Reviewing,
  success: Reviewed,
  execute: (input, _key, token) =>
    Program.gen(function* () {
      yield* (yield* Review).call({ ...input, token });
    }),
});
export const review = {
  role: "work",
  path: [],
  operation: "review",
  version: "1",
  events,
  input: Schema.Struct({ ...Reviewing.fields, token: reviewed.token }),
  answer: Schema.Void,
} as const;
export class Review extends Program.Service<Review, Program.Provider<typeof review>>()(
  "@kalfa/fabrika/review/Review",
) {}

export const declaration = Program.make("review", {
  args,
  inputs: {
    check: CommitBody.annotate({
      actions: ["turn", "publish"],
      description: "Pay an agent to review this commit, and publish its verdict.",
    }),
    "@reviewed": reviewed.answer.annotate({ actions: [] }),
  },
  events,
  outputs: {},
  startup: { actions: [] },
  needs: [{ service: Review, contract: review }],
});

export const implementation = Program.implement(declaration, {
  inputs: {
    check: ({ commit }, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        yield* reviewed({ id, metadata, args, commit });
      }),
    "@reviewed": ({ result }) =>
      Program.gen(function* () {
        if (result._tag !== "success") return;
        yield* Reviewed.match(result.value, {
          approved: ({ commit }) => Program.emit(declaration, "approved", { commit }),
          changes: ({ commit, notes }) =>
            Program.emit(declaration, "changes", { commit, notes: joined(notes) }),
          stuck: ({ why }) => Program.emit(declaration, "stuck", { why: reasons[why] }),
        });
      }),
  },
});
