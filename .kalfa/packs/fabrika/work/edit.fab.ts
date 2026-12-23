import { Program, Tool } from "@kalfa/program";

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
// A full id, as git prints it. The pack depends on the program package alone, so the form is written here.
const Hash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u));
const Commit = Hash.annotate({ identifier: "commit" });
const Tree = Hash.annotate({ identifier: "tree" });

/** One accepted edit of a job: which paid turn made it, and the exact commits it left in the project's own repository. */
export const Edit = Schema.Struct({
  /** The outermost job. */
  job: Words,
  /** The reference of the paid turn. */
  turn: Words,
  /** The request that asked for the edit. */
  request: Words,
  /** The accepted commit the edit stands on. */
  parent: Commit,
  /** Oldest first. */
  commits: Schema.NonEmptyArray(Schema.Struct({ commit: Commit, tree: Tree })),
  /** All the worktree held: the last commit's tree. */
  tree: Tree,
});
export type Edit = typeof Edit.Type;

/** Each way an edit ends without one, with its sentence for the room. */
const reasons = {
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
]);
const events = {
  edited: Program.say(Schema.Struct({ edit: Edit }), ({ edit: { commits } }) => ({
    _tag: "notice",
    text: "edited: " + commits.length + (commits.length === 1 ? " commit" : " commits"),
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
const Input = Schema.Struct({
  args: Schema.Struct(args),
  ...Work.fields,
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

export const declaration = Program.make("edit", {
  args,
  inputs: {
    write: Work.annotate({ actions: ["write"] }),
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
        yield* edited({ args, brief, plan, id: (yield* Program.Step).id });
      }),
    "@edited": ({ result }) =>
      Program.gen(function* () {
        if (result._tag === "success")
          yield* Outcome.match(result.value, {
            edited: ({ edit }) => Program.emit(declaration, "edited", { edit }),
            stuck: ({ why }) => Program.emit(declaration, "stuck", { why }),
          });
      }),
  },
});
