import { Program, State, Tool } from "@kalfa/program";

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

const delivery = { id: Program.DeliveryId, metadata: Program.Metadata };
export const field = {
  ticket: Positive,
  expected: Schema.Struct({ assignmentVersion: Positive, assignee: Schema.optionalKey(Person) }),
};
export const numbers = { ticket: Positive, revision: Positive };
const replacement = { ...field, assignee: Person };
const events = {
  assigned: Schema.Struct({ brief }).annotate({ final: true }),
  kept: Schema.Struct({ brief }).annotate({ final: true }),
  failed: Schema.Struct({ why: Schema.NonEmptyString }).annotate({ final: true }),
};
const landing = Schema.TaggedUnion({
  assigned: events.assigned.fields,
  kept: events.kept.fields,
  failed: events.failed.fields,
});
const results = {
  assigned: { ...numbers, assignee: Person, brief },
  changed: numbers,
  rejected: events.failed.fields,
};
export const assign = {
  role: "tracker",
  path: [],
  operation: "assign_ticket",
  version: "1",
  events,
  input: Schema.Struct({
    ...delivery,
    change: Schema.TaggedUnion({ assign: replacement, if_empty: { brief } }),
  }),
  answer: Schema.TaggedUnion({
    ...results,
    landing: { answer: landing },
    unavailable: {},
    failed: Program.refusal,
  }),
} as const;
export class AssignTicket extends Program.Service<AssignTicket, Program.Provider<typeof assign>>()(
  "@kalfa/fabrika/tickets/AssignTicket",
) {}
const call = Tool.make(assign.operation, {
  parameters: assign.input,
  success: Schema.TaggedUnion({ ...results, landing: { answer: landing } }),
  error: Program.Refused,
  execute: (input) =>
    Program.gen(function* () {
      const provider = yield* AssignTicket;
      return yield* Program.ask(() => provider.call(input));
    }),
});
const Result = Schema.TaggedUnion({ ...results, landing: { answer: landing } });
const answer = Schema.NullOr(Schema.Union([Schema.TaggedUnion(results), landing]));
const latest = State.make("latest", { schema: answer, defaultValue: () => null });
const actions = ["assign_ticket"];
export const declaration = Program.make("assign_ticket", {
  args: {},
  events,
  outputs: { answer },
  startup: { actions: [] },
  inputs: {
    assign: Schema.Struct(replacement).annotate({ actions }),
    if_empty: Schema.Struct({ brief }).annotate({ actions }),
  },
  needs: [{ service: AssignTicket, contract: assign }],
});
const submit = (change: typeof assign.input.fields.change.Type) =>
  Program.gen(function* () {
    const { id, metadata } = yield* Program.Step;
    const request = { change, id, metadata };
    const result = yield* call(request);
    const shown = Result.match(result, {
      landing: ({ answer }): typeof landing.Type => answer,
      assigned: ({ brief }): typeof landing.Type => ({ _tag: "assigned", brief }),
      changed: (): typeof landing.Type => ({ _tag: "failed", why: "Assignment changed" }),
      rejected: ({ why }): typeof landing.Type => ({ _tag: "failed", why }),
    });
    yield* latest.set(Result.guards.landing(result) ? result.answer : result);
    yield* landing.match(shown, {
      assigned: ({ brief }) => Program.emit(declaration, "assigned", { brief }),
      kept: ({ brief }) => Program.emit(declaration, "kept", { brief }),
      failed: ({ why }) => Program.emit(declaration, "failed", { why }),
    });
  });
export const implementation = Program.implement(declaration, {
  inputs: {
    assign: (data) => submit({ ...data, _tag: "assign" }),
    if_empty: (data) => submit({ ...data, _tag: "if_empty" }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});
