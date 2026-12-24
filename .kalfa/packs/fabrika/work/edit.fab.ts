import { Program, State, Tool } from "@kalfa/program";

import { CommitId } from "../checks.ts";

const { Schema } = Program;
const Positive = Program.PositiveInt;
const Words = Program.NonBlankString;
const target = { ticket: Positive, criterion: Positive, opening: Positive };
const subject = { ...target, project: Words, version: Positive };
const Evidence = Schema.Struct({
  ...subject,
  kind: Words,
  source: Words,
  reference: Words,
});
const line = { id: Positive, words: Words, version: Positive, opening: Positive };
const dropped = { person: Words, reason: Words };
const Open = Schema.Struct({ ...line, state: Schema.Literal("open"), evidence: Schema.Tuple([]) });
const Criterion = Schema.Union([
  Open,
  Schema.Struct({ ...line, state: Schema.Literal("met"), evidence: Schema.Tuple([Evidence]) }),
  Schema.Struct({
    ...line,
    state: Schema.Literal("dropped"),
    evidence: Schema.Tuple([]),
    ...dropped,
  }),
]);
const Id = Schema.NonEmptyString;
const Person = Schema.TaggedUnion({ human: { id: Id }, agent: { id: Id, owner: Id } });
const Link = Schema.TaggedUnion({
  parent: { ticket: Positive },
  child: { ticket: Positive },
  blockedBy: { ticket: Positive },
  blocks: { ticket: Positive },
  related: { ticket: Positive },
  provider: { provider: Id, id: Id, address: Id },
  change: { repository: Id, id: Id, address: Id },
});
const Part = Schema.Struct({
  text: Program.NonBlankString,
  publication: Schema.optionalKey(
    Schema.Struct({ id: Id, address: Id, createdAt: Schema.Int, updatedAt: Schema.Int }),
  ),
});
const plan = Schema.Struct({
  source: Id,
  version: Id,
  inputs: Id,
  result: Id,
  parts: Schema.NonEmptyArray(Part),
  corrections: Schema.Array(Part),
});
const Recorded = Schema.Struct({
  ...plan.fields,
  project: Id,
  ticket: Positive,
  accepted: Positive,
  request: Schema.Struct({ issuer: Id, local: Id }),
});
const brief = Schema.Struct({
  ticket: Positive,
  revision: Positive,
  author: Person,
  title: Id,
  titleVersion: Positive,
  body: Schema.String,
  bodyVersion: Positive,
  criteria: Schema.Array(Criterion),
  status: Schema.Literals(["triage", "in_progress", "done"]),
  assignmentVersion: Positive,
  assignee: Schema.optionalKey(Person),
  links: Schema.Array(Link),
  plan: Schema.optionalKey(Recorded),
});

/**
 * One accepted edit of a job: which paid turn made it, and the job's whole line of commits as that turn left it, in the project's own
 * repository. A commit and a tree are full ids, as git prints them. A commit has the shared check, since a script could not join this to a
 * program with a copy of it.
 */
export const Edit = Schema.Struct({
  /** The job that holds the ticket. */
  job: Words,
  /** The reference of the paid turn. */
  turn: Words,
  /** The request that asked for the edit. */
  request: Words,
  /** The job's starting commit, on which the whole line stands. */
  parent: CommitId,
  /** Oldest first. */
  commits: Schema.NonEmptyArray(Schema.Struct({ commit: CommitId, tree: Words })),
  /** All the worktree held: the last commit's tree. */
  tree: Words,
});
export type Edit = typeof Edit.Type;

/** Each way an edit ends without one, with its sentence for the room. */
export const reasons = {
  cut: "the builder's turn was cut off",
  stopped: "the builder stopped before it was done",
  refused: "the turn was not allowed",
  commits: "the builder left the wrong number of commits",
  tests: "the first commit changes no test",
  line: "the commits are not in one line on the accepted commit",
  left: "there are changes that are in no commit",
  mode: "an edit needs an executable file or a symlink",
  path: "a file path is not allowed",
  text: "a text file is not UTF-8",
  message: "a commit has no message",
  size: "the change is too large to read",
  worktree: "the worktree could not be read",
  nothing: "there is no edit to fix yet",
  no_planner_brief:
    "the planner's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/planner.md, build kalfa again, restart the project, then start this job again.",
  no_builder_brief:
    "the builder's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/builder.md, build kalfa again, restart the project, then start this job again.",
  no_reviewer_brief:
    "the reviewer's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/reviewer.md, build kalfa again, restart the project, then start this job again.",
} as const;
export const Why = Schema.Literals([
  "cut",
  "stopped",
  "refused",
  "commits",
  "tests",
  "line",
  "left",
  "mode",
  "path",
  "text",
  "message",
  "size",
  "worktree",
  "nothing",
  "no_planner_brief",
  "no_builder_brief",
  "no_reviewer_brief",
]);
const events = {
  /** `made` is how many of the edit's commits this turn left: its last ones. */
  edited: Program.say(Schema.Struct({ edit: Edit, made: Positive }), ({ made }) => ({
    _tag: "notice",
    text: "edited: " + made + (made === 1 ? " commit" : " commits"),
  })),
  stuck: Program.say(Schema.Struct({ why: Why }), ({ why }) => ({
    _tag: "notice",
    text: "stuck: " + reasons[why],
  })),
};
const Outcome = Schema.TaggedUnion({
  edited: events.edited.fields,
  stuck: events.stuck.fields,
});

const args = { ticket: Positive, by: Program.ActorName };
/** What a plan check that is ready gives. */
const Work = Schema.Struct({ brief, plan: Recorded });
/** What to put right, in the words of whoever sends it. The brief and the plan are read from the ticket again. */
const Fix = Schema.Struct({ notes: Words });
/**
 * The same as a script sends it: any text. Each program that says what is wrong checks its words in its own way, and a script joins none of them
 * to a check of ours. So the step itself looks for words in the notes.
 */
const SentFix = Schema.Struct({ notes: Schema.String });
const hasWords = Schema.is(Words);
const Input = Schema.Struct({
  args: Schema.Struct(args),
  ask: Schema.TaggedUnion({ write: Work.fields, fix: Fix.fields }),
  id: Program.DeliveryId,
});
export const edited: Tool.Deferred<
  "edit.write",
  typeof Input,
  typeof Outcome,
  typeof Schema.Never,
  Write
> = Tool.deferred("edit.write", {
  parameters: Input,
  success: Outcome,
  execute: (input, _key, token) =>
    Program.gen(function* () {
      yield* (yield* Write).call({ ...input, token });
    }),
});
export const write = {
  role: "work",
  path: [],
  operation: "write",
  version: "1",
  events,
  input: Schema.Struct({ ...Input.fields, token: edited.token }),
  answer: Schema.Void,
} as const;
export class Write extends Program.Service<Write, Program.Provider<typeof write>>()(
  "@kalfa/fabrika/work/Write",
) {}

/** Whether this step was asked to write yet, and whether any such ask has its answer. */
const progress = State.make("progress", {
  schema: Schema.Literals(["none", "asked", "answered"]),
  defaultValue: () => "none" as const,
});
/** A fix with blank notes, or one that came while the first write still runs. This one send is refused, and nothing is paid for. */
export class RefusedFix extends Schema.TaggedError<RefusedFix>()("RefusedFix", {
  reason: Schema.Literals(["blank", "early"]),
}) {}

export const declaration = Program.make("edit", {
  args,
  inputs: {
    // `turn`, since a builder is paid for each write and each fix. A question that leads here names who pays.
    write: Work.annotate({
      actions: ["turn", "write"],
      description: "Pay a builder to write the change.",
    }),
    fix: SentFix.annotate({
      actions: ["turn", "fix"],
      description: "Pay a builder to fix the change.",
    }),
    "@edited": edited.answer.annotate({ actions: [] }),
  },
  events,
  outputs: {},
  startup: { actions: [] },
  needs: [{ service: Write, contract: write }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    write: ({ brief, plan }, { args }) =>
      Program.gen(function* () {
        yield* progress.update((now) => (now === "none" ? "asked" : now));
        const ask = { _tag: "write", brief, plan } as const;
        yield* edited({ args, ask, id: (yield* Program.Step).id });
      }),
    fix: ({ notes }, { args }) =>
      Program.gen(function* () {
        if (!hasWords(notes)) return yield* new RefusedFix({ reason: "blank" });
        const now = yield* progress;
        if (now === "none") return yield* Program.emit(declaration, "stuck", { why: "nothing" });
        if (now === "asked") return yield* new RefusedFix({ reason: "early" });
        yield* edited({ args, ask: { _tag: "fix", notes }, id: (yield* Program.Step).id });
      }),
    "@edited": ({ result }) =>
      Program.gen(function* () {
        if (result._tag !== "success") return;
        yield* progress.set("answered");
        yield* Outcome.match(result.value, {
          edited: ({ edit, made }) => Program.emit(declaration, "edited", { edit, made }),
          stuck: ({ why }) => Program.emit(declaration, "stuck", { why }),
        });
      }),
  },
});
