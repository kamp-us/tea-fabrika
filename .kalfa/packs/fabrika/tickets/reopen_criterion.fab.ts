import { Program, State } from "@kalfa/program";

const { Schema } = Program;
const Positive = Schema.Int.check(Schema.isGreaterThan(0));
const Words = Schema.String.check(Schema.isPattern(/\S/u));
const target = { ticket: Positive, criterion: Positive, opening: Positive };
const decision = { ...target, reason: Words };
const rejected = Schema.Struct({ why: Words }).annotate({ final: true });
const events = {
  reopened: Schema.Struct({ ticket: Positive, revision: Positive, opening: Positive }).annotate({
    final: true,
  }),
  rejected,
};
const results = { reopened: events.reopened.fields, rejected: rejected.fields };
const Answer = Schema.TaggedUnion(results);
class TicketFailure extends Schema.TaggedError<TicketFailure>()("TicketFailure", {
  reason: Schema.Literals(["denied", "invalid", "unavailable"]),
}) {}
const failed = { reason: TicketFailure.fields.reason };
export const reopen = {
  role: "tracker",
  path: [],
  version: "1",
  operation: "reopen_criterion",
  events,
  input: Schema.Struct({
    args: Schema.Struct(decision),
    id: Program.DeliveryId,
    metadata: Program.Metadata,
  }),
  answer: Schema.TaggedUnion({ ...results, failed }),
} as const;
export class ReopenCriterion extends Program.Service<
  ReopenCriterion,
  Program.Provider<typeof reopen>
>()("@kalfa/fabrika/tickets/ReopenCriterion") {}

const answer = Schema.NullOr(Answer);
const latest = State.make("latest", { schema: answer, defaultValue: () => null });
export const declaration = Program.make("reopen_criterion", {
  args: decision,
  events,
  outputs: { answer },
  startup: { actions: [] },
  inputs: {
    "@wake": Schema.Record(Schema.String, Schema.Never).annotate({ actions: ["reopen_criterion"] }),
  },
  needs: [{ service: ReopenCriterion, contract: reopen }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    "@wake": (_, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const result = yield* (yield* ReopenCriterion).call({ args, id, metadata });
        if (reopen.answer.guards.failed(result))
          return yield* new TicketFailure({ reason: result.reason });
        yield* latest.set(result);
        yield* Answer.match(result, {
          reopened: ({ ticket, revision, opening }) =>
            Program.emit(declaration, "reopened", { ticket, revision, opening }),
          rejected: ({ why }) => Program.emit(declaration, "rejected", { why }),
        });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});
