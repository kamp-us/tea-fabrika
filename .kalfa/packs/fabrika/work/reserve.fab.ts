import { Program, State, Tool } from "@kalfa/program";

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

const args = { work: Schema.NonEmptyString };
/** The reasons the host gives, as a room shows them. Any other could hold private text, so it is not shown. */
const reasons = new Map([["Request refused", "the request was refused"]]);
const failure = ({ why }: { readonly why: string }) =>
  ({
    _tag: "step",
    result: "failed",
    text: "failed to reserve the work: " + (reasons.get(why) ?? "the reason is not shown here"),
  }) as const;
const events = {
  held: Program.say(Schema.Struct({ brief }).annotate({ final: true }), ({ brief }) => ({
    _tag: "notice",
    text: "reserved the work on ticket " + brief.ticket,
  })),
  busy: Program.say(
    Schema.Struct({ why: Schema.NonEmptyString }).annotate({ final: true }),
    () => ({
      _tag: "step",
      result: "failed",
      text: "failed to reserve the work: another job already has this work",
    }),
  ),
  failed: Program.say(
    Schema.Struct({ why: Schema.NonEmptyString }).annotate({ final: true }),
    failure,
  ),
};
const results = {
  held: events.held.fields,
  busy: events.busy.fields,
  failed: events.failed.fields,
};
const Result = Schema.TaggedUnion(results);
export const reserve = {
  role: "work",
  path: [],
  operation: "reserve",
  version: "1",
  events,
  input: Schema.Struct({ ...delivery, args: Schema.Struct(args), brief }),
  answer: Schema.TaggedUnion({ ...results, unavailable: {} }),
} as const;
export class Reserve extends Program.Service<Reserve, Program.Provider<typeof reserve>>()(
  "@kalfa/fabrika/work/Reserve",
) {}
const call = Tool.make(reserve.operation, {
  parameters: reserve.input,
  success: Result,
  execute: (input) =>
    Program.gen(function* () {
      const provider = yield* Reserve;
      return yield* Program.retryWhile(
        () => provider.call(input),
        reserve.answer.guards.unavailable,
      );
    }),
});
const answer = Schema.NullOr(Result);
const latest = State.make("latest", { schema: answer, defaultValue: () => null });
export const declaration = Program.make("reserve", {
  args,
  events,
  outputs: { answer },
  startup: { actions: [] },
  inputs: {
    take: Schema.Struct({ brief }).annotate({
      actions: ["reserve"],
      description: "Reserve the work on a ticket.",
    }),
  },
  needs: [{ service: Reserve, contract: reserve }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    take: ({ brief }, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const request = { args, brief, id, metadata };
        const result = yield* call(request);
        yield* latest.set(result);
        yield* Result.match(result, {
          held: ({ brief }) => Program.emit(declaration, "held", { brief }),
          busy: ({ why }) => Program.emit(declaration, "busy", { why }),
          failed: ({ why }) => Program.emit(declaration, "failed", { why }),
        });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});
