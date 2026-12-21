import { Program, State } from "@kalfa/program";

const { Schema } = Program;
const Positive = Schema.Int.check(Schema.isGreaterThan(0));
const Words = Schema.String.check(Schema.isPattern(/\S/u));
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
  text: Schema.String.check(Schema.isPattern(/\S/u)),
  publication: Schema.optionalKey(
    Schema.Struct({ id: Id, address: Id, createdAt: Schema.Int, updatedAt: Schema.Int }),
  ),
});
export const plan = Schema.Struct({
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
export const brief = Schema.Struct({
  ticket: Positive,
  revision: Positive,
  title: Id,
  titleVersion: Positive,
  body: Schema.String,
  bodyVersion: Positive,
  criteria: Schema.Array(Criterion),
  status: Schema.Literals(["triage", "done"]),
  assignmentVersion: Positive,
  assignee: Schema.optionalKey(Person),
  links: Schema.Array(Link),
  plan: Schema.optionalKey(Recorded),
});

const args = { ticket: Positive };
const events = {
  found: Schema.Struct({ brief }).annotate({ final: true }),
  missing: Schema.Struct({ why: Schema.NonEmptyString }).annotate({ final: true }),
};
const results = { found: events.found.fields, missing: events.missing.fields };
const Result = Schema.TaggedUnion(results);
class TicketFailure extends Schema.TaggedError<TicketFailure>()("TicketFailure", {
  reason: Schema.Literals(["denied", "invalid", "unavailable"]),
}) {}
export const read = {
  role: "tracker",
  path: [],
  operation: "read_ticket",
  version: "1",
  events,
  input: Schema.Struct({
    args: Schema.Struct(args),
    id: Program.DeliveryId,
    metadata: Program.Metadata,
  }),
  answer: Schema.TaggedUnion({ ...results, failed: { reason: TicketFailure.fields.reason } }),
} as const;
export class ReadTicket extends Program.Service<ReadTicket, Program.Provider<typeof read>>()(
  "@kalfa/fabrika/tickets/ReadTicket",
) {}

const answer = Schema.NullOr(Result);
const latest = State.make("latest", { schema: answer, defaultValue: () => null });
export const declaration = Program.make("read_ticket", {
  args,
  events,
  outputs: { answer },
  startup: { actions: [] },
  inputs: {
    "@wake": Schema.Record(Schema.String, Schema.Never).annotate({ actions: ["read_ticket"] }),
  },
  needs: [{ service: ReadTicket, contract: read }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    "@wake": (_, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const result = yield* (yield* ReadTicket).call({ args, id, metadata });
        if (read.answer.guards.failed(result))
          return yield* new TicketFailure({ reason: result.reason });
        yield* latest.set(result);
        yield* Result.match(result, {
          found: ({ brief }) => Program.emit(declaration, "found", { brief }),
          missing: ({ why }) => Program.emit(declaration, "missing", { why }),
        });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});
