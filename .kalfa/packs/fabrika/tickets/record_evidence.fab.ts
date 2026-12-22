import { Program, State } from "@kalfa/program";

const { Schema } = Program;
// The shared ones: a script may hand a checked value on only where both programs hold the same check.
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
/** The reasons the host gives, as a room shows them. Any other could hold private text, so it is not shown. */
const reasons = new Map([
  ["Request changed", "the request changed after it was sent"],
  ["Ticket or criterion changed", "the ticket or its criterion changed"],
  ["Evidence does not fit this criterion", "the evidence does not fit this criterion"],
]);
const failure = ({ why }: { readonly why: string }) =>
  ({
    _tag: "step",
    result: "failed",
    text: "failed to record the evidence: " + (reasons.get(why) ?? "the reason is not shown here"),
  }) as const;
const rejected = Program.say(Schema.Struct({ why: Words }).annotate({ final: true }), failure);
const events = {
  closed: Program.say(Schema.Struct({ close: Close }).annotate({ final: true }), ({ close }) => ({
    _tag: "notice",
    text: "recorded the evidence. Ticket " + close.ticket + " has no open criterion left",
  })),
  remaining: Program.say(
    Schema.Struct({ remaining: Remaining }).annotate({ final: true }),
    ({ remaining: { ticket, criteria } }) => ({
      _tag: "notice",
      text:
        "recorded the evidence. Open criteria left on ticket " + ticket + ": " + criteria.length,
    }),
  ),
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
export const record = {
  role: "tracker",
  path: [],
  version: "1",
  operation: "record_evidence",
  events,
  input: Schema.Struct({
    args: Schema.Struct(target),
    id: Program.DeliveryId,
    metadata: Program.Metadata,
    evidence: Evidence,
  }),
  answer: Schema.TaggedUnion({ ...results, failed }),
} as const;
export class RecordEvidence extends Program.Service<
  RecordEvidence,
  Program.Provider<typeof record>
>()("@kalfa/fabrika/tickets/RecordEvidence") {}

const answer = Schema.NullOr(Answer);
const latest = State.make("latest", { schema: answer, defaultValue: () => null });
export const declaration = Program.make("record_evidence", {
  args: target,
  events,
  outputs: { answer },
  startup: { actions: [] },
  inputs: {
    record: Schema.Struct({ evidence: Evidence }).annotate({
      actions: ["record_evidence"],
      description: "Record evidence on a ticket.",
    }),
  },
  needs: [{ service: RecordEvidence, contract: record }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    record: ({ evidence }, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const result = yield* (yield* RecordEvidence).call({ args, id, metadata, evidence });
        if (record.answer.guards.failed(result))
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
