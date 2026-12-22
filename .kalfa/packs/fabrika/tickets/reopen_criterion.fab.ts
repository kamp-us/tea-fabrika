import { Program, State } from "@kalfa/program";

const { Schema } = Program;
const Positive = Schema.Int.check(Schema.isGreaterThan(0));
const Words = Schema.String.check(Schema.isPattern(/\S/u));
const target = { ticket: Positive, criterion: Positive, opening: Positive };
const decision = { ...target, reason: Words };
/** The reasons the host gives, as a room shows them. Any other could hold private text, so it is not shown. */
const reasons = new Map([
  ["Request changed", "the request changed after it was sent"],
  ["Ticket or criterion changed", "the ticket or its criterion changed"],
]);
const failure = ({ why }: { readonly why: string }) =>
  ({
    _tag: "step",
    result: "failed",
    text: "failed to reopen the criterion: " + (reasons.get(why) ?? "the reason is not shown here"),
  }) as const;
const rejected = Program.say(Schema.Struct({ why: Words }).annotate({ final: true }), failure);
const events = {
  reopened: Program.say(
    Schema.Struct({ ticket: Positive, revision: Positive, opening: Positive }).annotate({
      final: true,
    }),
    ({ ticket }) => ({ _tag: "notice", text: "reopened a criterion of ticket " + ticket }),
  ),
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
