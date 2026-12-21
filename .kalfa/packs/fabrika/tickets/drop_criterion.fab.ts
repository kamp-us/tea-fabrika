import { Program, State } from "@kalfa/program";

const { Schema } = Program;
const Positive = Schema.Int.check(Schema.isGreaterThan(0));
const Words = Schema.String.check(Schema.isPattern(/\S/u));
const target = { ticket: Positive, criterion: Positive, opening: Positive };
const decision = { ...target, reason: Words };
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
const Finished = Schema.TaggedUnion({
  met: { ...subject, evidence: Evidence },
  dropped: { ...subject, ...dropped },
});
const Close = Schema.Struct({
  ...subject,
  revision: Positive,
  criteria: Schema.NonEmptyArray(Finished),
});
const Remaining = Schema.Struct({
  ticket: Positive,
  revision: Positive,
  criteria: Schema.NonEmptyArray(Open),
});
const rejected = Schema.Struct({ why: Words }).annotate({ final: true });
const events = {
  closed: Schema.Struct({ close: Close }).annotate({ final: true }),
  remaining: Schema.Struct({ remaining: Remaining }).annotate({ final: true }),
  rejected,
};
const results = {
  closed: events.closed.fields,
  remaining: events.remaining.fields,
  rejected: rejected.fields,
};
const Answer = Schema.TaggedUnion(results);
class TicketFailure extends Schema.TaggedError<TicketFailure>()("TicketFailure", {
  reason: Schema.Literals(["denied", "invalid", "unavailable"]),
}) {}
const failed = { reason: TicketFailure.fields.reason };
export const drop = {
  role: "tracker",
  path: [],
  version: "1",
  operation: "drop_criterion",
  events,
  input: Schema.Struct({
    args: Schema.Struct(decision),
    id: Program.DeliveryId,
    metadata: Program.Metadata,
  }),
  answer: Schema.TaggedUnion({ ...results, failed }),
} as const;
export class DropCriterion extends Program.Service<DropCriterion, Program.Provider<typeof drop>>()(
  "@kalfa/fabrika/tickets/DropCriterion",
) {}

const answer = Schema.NullOr(Answer);
const latest = State.make("latest", { schema: answer, defaultValue: () => null });
export const declaration = Program.make("drop_criterion", {
  args: decision,
  events,
  outputs: { answer },
  startup: { actions: [] },
  inputs: {
    "@wake": Schema.Record(Schema.String, Schema.Never).annotate({ actions: ["drop_criterion"] }),
  },
  needs: [{ service: DropCriterion, contract: drop }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    "@wake": (_, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const result = yield* (yield* DropCriterion).call({ args, id, metadata });
        if (drop.answer.guards.failed(result))
          return yield* new TicketFailure({ reason: result.reason });
        yield* latest.set(result);
        yield* Answer.match(result, {
          closed: ({ close }) => Program.emit(declaration, "closed", { close }),
          remaining: ({ remaining }) => Program.emit(declaration, "remaining", { remaining }),
          rejected: ({ why }) => Program.emit(declaration, "rejected", { why }),
        });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});
