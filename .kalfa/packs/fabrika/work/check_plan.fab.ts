import { Program, State } from "@kalfa/program";

const { Schema } = Program;
const delivery = { id: Program.DeliveryId, metadata: Program.Metadata };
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

/** Each way a check ends blocked, with its sentence for the caller and for the room. */
const reasons = {
  absent: "There is no recorded plan.",
  stale: "The plan no longer fits the work.",
  denied: "The plan check was refused.",
  unverified: "Verify the plan and its inputs before continuing.",
  ambiguous: "Choose which plan to check.",
  no_planner:
    "This kalfa has no plan_work, so it cannot check the saved plan. Install a kalfa that has it.",
};
const sentences = new Set(Object.values(reasons));
const events = {
  ready: Program.say(
    Schema.Struct({ brief, plan: Recorded }).annotate({ final: true }),
    ({ brief }) => ({ _tag: "notice", text: "the plan for ticket " + brief.ticket + " fits" }),
  ),
  blocked: Program.say(Schema.Struct({ why: Words }).annotate({ final: true }), ({ why }) => ({
    _tag: "step",
    result: "failed",
    // Any other text could be private.
    text:
      "failed to check the plan: " + (sentences.has(why) ? why : "the reason is not shown here"),
  })),
};
const Difference = Schema.TaggedUnion({
  requirement: { field: Schema.Literals(["title", "titleVersion", "body", "bodyVersion"]) },
  criterion: {
    id: Positive,
    field: Schema.Literals(["added", "removed", "words", "version", "opening", "counts"]),
  },
  read: {
    field: Schema.Literals([
      "repository",
      "commit",
      "instructions",
      "records",
      "planning",
      "settings",
      "harness",
      "model",
      "effort",
    ]),
  },
  answer: { question: Words },
});
const results = {
  ready: events.ready.fields,
  absent: {},
  stale: { plan: Recorded, differences: Schema.NonEmptyArray(Difference) },
  wait: {
    reason: Schema.Literals(["denied", "ambiguous", "unverified", "no_planner"]),
    plan: Schema.optionalKey(Recorded),
  },
};
const Result = Schema.TaggedUnion(results);
export const check = {
  role: "work",
  path: [],
  operation: "check_plan",
  version: "1",
  events,
  input: Schema.Struct({ ...delivery, brief }),
  answer: Schema.TaggedUnion({ ...results, unavailable: {} }),
} as const;
export class CheckPlan extends Program.Service<CheckPlan, Program.Provider<typeof check>>()(
  "@kalfa/fabrika/work/CheckPlan",
) {}
const answer = Schema.NullOr(Result);
const latest = State.make("latest", { schema: answer, defaultValue: () => null });
export const declaration = Program.make("check_plan", {
  args: {},
  events,
  outputs: { answer },
  startup: { actions: [] },
  inputs: {
    check: Schema.Struct({ brief }).annotate({
      actions: ["check_plan"],
      description: "Check a plan against its ticket.",
    }),
  },
  needs: [{ service: CheckPlan, contract: check }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    check: ({ brief }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const provider = yield* CheckPlan;
        const result = yield* Program.retryWhile(
          () => provider.call({ id, metadata, brief }),
          check.answer.guards.unavailable,
        );
        yield* latest.set(result);
        const blocked = (why: string) => Program.emit(declaration, "blocked", { why });
        yield* Result.match(result, {
          ready: ({ brief, plan }) => Program.emit(declaration, "ready", { brief, plan }),
          absent: () => blocked(reasons.absent),
          stale: () => blocked(reasons.stale),
          wait: ({ reason }) => blocked(reasons[reason]),
        });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});
