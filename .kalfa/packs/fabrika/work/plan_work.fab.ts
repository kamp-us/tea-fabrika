// Finds or prepares the plan of one ticket. `check` is free. `prepare` is the only input that can pay for a planning turn, and its answer comes
// back later as `@prepared`. `answer` takes a person's choice and never pays.
import { Program, State, Tool } from "@kalfa/program";

const { Schema } = Program;
// The brief, the plan and the answers of the free check are those of `check_plan`. A program of a pack imports no other program, so they are
// written again here, and a law keeps the two alike. The check alone has the reasons about a role brief.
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
  text: Words,
  publication: Schema.optionalKey(
    Schema.Struct({ id: Id, address: Id, createdAt: Schema.Int, updatedAt: Schema.Int }),
  ),
});
const Plan = Schema.Struct({
  source: Id,
  version: Id,
  inputs: Id,
  result: Id,
  parts: Schema.NonEmptyArray(Part),
  corrections: Schema.Array(Part),
});
const plan = Schema.Struct({
  ...Plan.fields,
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
  plan: Schema.optionalKey(plan),
});

const args = { ticket: Positive, by: Program.ActorName };

/** An agent's own words may show in a room only as one line in which nothing is hidden: no control, direction or invisible character. */
const plain = (most: number) =>
  Words.check(Schema.isMaxLength(most), Schema.isPattern(/^[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]*$/u));
/** One word, so that a person can type it after `--choice`. */
const Name = plain(100).check(Schema.isPattern(/^\S+$/u));
const question = {
  question: plain(300),
  choices: Schema.Array(Schema.Struct({ name: Name, means: plain(100) })).check(
    Schema.isMinLength(2),
    Schema.makeFilter(
      (choices) => new Set(choices.map(({ name }) => name)).size === choices.length,
    ),
  ),
};
/** A planner's question, as a room may show it. A host reads an agent's words with this before it saves them. */
export const Question = Schema.Struct(question);

/** Each way planning ends without a plan, with its sentence for the caller and for the room. */
const reasons = {
  denied: "The plan check was refused.",
  unverified: "Verify the plan and its inputs before continuing.",
  ambiguous: "Choose which plan to check.",
  cut: "The planner's turn was cut off.",
  stopped: "The planner stopped before it was done.",
  unreadable: "The planner's answer could not be read. Run plan again to pay for a new one.",
  long: "The plan is too long. Split the ticket or raise plan.bytes.",
  changed: "The ticket changed while the plan was written. Run plan again for the new words.",
  another: "This answer needs another planning turn. Run plan again to pay for it.",
  repeated: "This job already had its planning turn. Run plan again to pay for another.",
  asker: "The person who asked may not use this agent here. Ask someone who may.",
  payer:
    "Nobody pays for this agent here. Its owner is not in this project, or may not use this room.",
  start: "The agent could not start. Look at its computer, then run plan again.",
  lost: "This job no longer holds the ticket. Run plan again.",
  agent: "This name is not an agent that can plan. Choose another with --by.",
  no_planner_brief:
    "The planner's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/planner.md, build kalfa again, restart the project, then start this job again.",
  no_builder_brief:
    "The builder's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/builder.md, build kalfa again, restart the project, then start this job again.",
  no_reviewer_brief:
    "The reviewer's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/reviewer.md, build kalfa again, restart the project, then start this job again.",
};
/** Whose role brief this project cannot use. A job takes all three at once, so one bad one stops it before anything is paid. */
const noBrief = ["no_planner_brief", "no_builder_brief", "no_reviewer_brief"] as const;
const sentences = new Set(Object.values(reasons));

const events = {
  needs_plan: Program.say(Schema.Struct({ brief }), ({ brief }) => ({
    _tag: "notice",
    text: "ticket " + brief.ticket + " needs a plan",
  })),
  /** The id is that of the request whose answer this is, so each question has a new one. */
  asks: Program.say(
    Schema.Struct({ id: Program.DeliveryId, ...question }),
    ({ id, question, choices }) => ({
      _tag: "question",
      question: id,
      text: [question, ...choices.map(({ name, means }) => name + ": " + means)].join(" "),
    }),
  ),
  ready: Program.say(
    Schema.Struct({
      brief,
      plan,
      answered: Schema.optionalKey(Schema.Struct({ question: Program.DeliveryId, choice: Name })),
    }),
    ({ brief, answered }) =>
      answered
        ? {
            _tag: "answer",
            question: answered.question,
            text:
              "chose " + answered.choice + ". The plan for ticket " + brief.ticket + " is ready",
          }
        : { _tag: "notice", text: "the plan for ticket " + brief.ticket + " is ready" },
  ),
  blocked: Program.say(Schema.Struct({ why: Words }), ({ why }) => ({
    _tag: "step",
    result: "failed",
    // Any other text could be private.
    text: "failed to plan: " + (sentences.has(why) ? why : "the reason is not shown here"),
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
  ready: { brief, plan },
  absent: {},
  stale: { plan, differences: Schema.NonEmptyArray(Difference) },
  wait: {
    // `no_planner` is here only because `check_plan` has it. A kalfa with this program never gives it, and 4441 removes it with `noPlanner`.
    reason: Schema.Literals(["denied", "ambiguous", "unverified", "no_planner", ...noBrief]),
    plan: Schema.optionalKey(plan),
  },
};
const Result = Schema.TaggedUnion(results);

/** The admitted input an operation belongs to, and what the process was started with. The host checks both against its own saved request. */
const request = {
  id: Program.DeliveryId,
  metadata: Program.Metadata,
  args: Schema.Struct(args),
};
const role = { role: "plan", path: [], version: "1" } as const;
const { needs_plan, ...ends } = events;

export const check = {
  ...role,
  operation: "check",
  events: { needs_plan, ready: events.ready, blocked: events.blocked },
  input: Schema.Struct({ ...request, brief }),
  answer: Schema.TaggedUnion({ ...results, unavailable: {} }),
} as const;
export class Check extends Program.Service<Check, Program.Provider<typeof check>>()(
  "@kalfa/fabrika/work/plan_work/Check",
) {}

// A tool, so that every try is one request to one saved host.
const find = Tool.make("plan_work.check", {
  parameters: check.input,
  success: Result,
  execute: (input) =>
    Program.gen(function* () {
      const host = yield* Check;
      return yield* Program.retryWhile(() => host.call(input), check.answer.guards.unavailable);
    }),
});

const Preparing = Schema.Struct({ ...request, brief });
/** How a `prepare` ended. A turn that waits, or a read that does not answer, is no ending: the host looks again and pays nothing. */
const Prepared = Schema.TaggedUnion({
  /** Every part is saved and read back. */
  ready: { brief, plan },
  asks: question,
  blocked: {
    why: Schema.Literals([
      "denied",
      "unverified",
      "ambiguous",
      "cut",
      "stopped",
      "unreadable",
      "long",
      "changed",
      "repeated",
      "asker",
      "payer",
      "start",
      "lost",
      "agent",
      ...noBrief,
    ]),
  },
});
const Settled = Schema.Struct({ request: Program.DeliveryId, outcome: Prepared });
/** One planning request, handed to the host. Its answer comes back later as `@prepared`, naming the request it is for. */
export const prepared: Tool.Deferred<
  "plan_work.prepare",
  typeof Preparing,
  typeof Settled,
  typeof Schema.Never,
  Prepare
> = Tool.deferred("plan_work.prepare", {
  parameters: Preparing,
  success: Settled,
  execute: (input, _key, token) =>
    Program.gen(function* () {
      yield* (yield* Prepare).call({ ...input, token });
    }),
});
export const prepare = {
  ...role,
  operation: "prepare",
  events: ends,
  input: Schema.Struct({ ...Preparing.fields, token: prepared.token }),
  answer: Schema.Void,
} as const;
export class Prepare extends Program.Service<Prepare, Program.Provider<typeof prepare>>()(
  "@kalfa/fabrika/work/plan_work/Prepare",
) {}

const answers = {
  /** `choice` is the saved one: the first answer to a question wins. */
  ready: { brief, plan, choice: Name },
  /** The choice was not one of those offered. The question comes again, and its id is this request's. */
  asks: question,
  blocked: {
    why: Schema.Literals([
      "denied",
      "unverified",
      "ambiguous",
      "long",
      "changed",
      "another",
      "lost",
    ]),
  },
};
const Answered = Schema.TaggedUnion(answers);
export const answer = {
  ...role,
  operation: "answer",
  events: ends,
  /** `question` is the open question's id, the one its event gave. */
  input: Schema.Struct({
    ...request,
    question: Program.DeliveryId,
    choice: Words,
  }),
  answer: Schema.TaggedUnion({ ...answers, unavailable: {} }),
} as const;
export class Answer extends Program.Service<Answer, Program.Provider<typeof answer>>()(
  "@kalfa/fabrika/work/plan_work/Answer",
) {}
const choose = Tool.make("plan_work.answer", {
  parameters: answer.input,
  success: Answered,
  execute: (input) =>
    Program.gen(function* () {
      const host = yield* Answer;
      return yield* Program.retryWhile(() => host.call(input), answer.answer.guards.unavailable);
    }),
});

/** The question that waits for a person, by its id. */
const open = State.make("open", {
  schema: Schema.NullOr(Program.DeliveryId),
  defaultValue: () => null,
});
export const declaration = Program.make("plan_work", {
  args,
  events,
  outputs: {},
  startup: { actions: [] },
  inputs: {
    check: Schema.Struct({ brief }).annotate({ actions: [] }),
    prepare: Schema.Struct({ brief }).annotate({
      actions: ["turn"],
      description: "Pay an agent to write the plan.",
    }),
    answer: Schema.Struct({ choice: Words }).annotate({
      actions: ["publish"],
      description: "Publish the plan with this choice.",
    }),
    "@prepared": prepared.answer.annotate({ actions: [] }),
  },
  needs: [
    { service: Check, contract: check },
    { service: Prepare, contract: prepare },
    { service: Answer, contract: answer },
  ],
});

const blocked = (why: keyof typeof reasons) =>
  Program.emit(declaration, "blocked", { why: reasons[why] });
const ask = (id: typeof Program.DeliveryId.Type, asked: typeof Question.Type) =>
  Program.gen(function* () {
    yield* open.set(id);
    yield* Program.emit(declaration, "asks", { id, ...asked });
  });

export const implementation = Program.implement(declaration, {
  inputs: {
    check: ({ brief }, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const found = yield* find({ id, metadata, args, brief });
        // Only a proven absence or a proven difference may lead to a paid turn.
        const needed = () => Program.emit(declaration, "needs_plan", { brief });
        yield* Result.match(found, {
          ready: ({ brief, plan }) => Program.emit(declaration, "ready", { brief, plan }),
          absent: needed,
          stale: needed,
          wait: ({ reason }) => blocked(reason === "no_planner" ? "unverified" : reason),
        });
      }),
    prepare: ({ brief }, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        yield* prepared({ id, metadata, args, brief });
      }),
    "@prepared": ({ result }) =>
      Program.gen(function* () {
        if (result._tag !== "success") return;
        const { request, outcome } = result.value;
        yield* Prepared.match(outcome, {
          ready: ({ brief, plan }) => Program.emit(declaration, "ready", { brief, plan }),
          asks: ({ question, choices }) => ask(request, { question, choices }),
          blocked: ({ why }) => blocked(why),
        });
      }),
    answer: ({ choice }, { args }) =>
      Program.gen(function* () {
        const question = yield* open;
        if (question === null) return;
        const { id, metadata } = yield* Program.Step;
        const result = yield* choose({ id, metadata, args, question, choice });
        yield* Answered.match(result, {
          ready: ({ brief, plan, choice }) =>
            Program.gen(function* () {
              yield* open.set(null);
              const answered = { question, choice };
              yield* Program.emit(declaration, "ready", { brief, plan, answered });
            }),
          asks: ({ question, choices }) => ask(id, { question, choices }),
          blocked: ({ why }) => blocked(why),
        });
      }),
  },
});
