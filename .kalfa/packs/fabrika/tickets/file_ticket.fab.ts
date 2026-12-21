import { Program, State } from "@kalfa/program";

const { Schema } = Program;
const Words = Schema.String.check(Schema.isPattern(/\S/u));
const Criteria = Schema.Array(Words);
const json = Schema.fromJsonString(Criteria);
const valid = Schema.decodeUnknownOption(json);
const args = {
  title: Words,
  body: Schema.String,
  criteria: Schema.Union([
    Criteria,
    Schema.String.check(Schema.makeFilter((text) => "value" in valid(text))),
  ]),
};
export const contents = Schema.Struct({ ...args, criteria: Schema.Union([Criteria, json]) });
const Positive = Schema.Int.check(Schema.isGreaterThan(0));
const events = {
  filed: Schema.Struct({ ticket: Positive, revision: Positive }).annotate({ final: true }),
  rejected: Schema.Struct({ why: Schema.NonEmptyString }).annotate({ final: true }),
};
const results = { filed: events.filed.fields, rejected: events.rejected.fields };
const Result = Schema.TaggedUnion(results);
class TicketFailure extends Schema.TaggedError<TicketFailure>()("TicketFailure", {
  reason: Schema.Literals(["denied", "invalid", "unavailable"]),
}) {}
export const file = {
  role: "tracker",
  path: [],
  operation: "file_ticket",
  version: "1",
  events,
  input: Schema.Struct({
    args: Schema.Struct(args),
    id: Program.DeliveryId,
    metadata: Program.Metadata,
  }),
  answer: Schema.TaggedUnion({ ...results, failed: { reason: TicketFailure.fields.reason } }),
} as const;
export class FileTicket extends Program.Service<FileTicket, Program.Provider<typeof file>>()(
  "@kalfa/fabrika/tickets/FileTicket",
) {}

const answer = Schema.NullOr(Result);
const latest = State.make("latest", { schema: answer, defaultValue: () => null });
export const declaration = Program.make("file_ticket", {
  args,
  events,
  outputs: { answer },
  startup: { actions: [] },
  inputs: {
    "@wake": Schema.Record(Schema.String, Schema.Never).annotate({ actions: ["file_ticket"] }),
  },
  needs: [{ service: FileTicket, contract: file }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    "@wake": (_, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const result = yield* (yield* FileTicket).call({ args, id, metadata });
        if (file.answer.guards.failed(result))
          return yield* new TicketFailure({ reason: result.reason });
        yield* latest.set(result);
        yield* Result.match(result, {
          filed: ({ ticket, revision }) => Program.emit(declaration, "filed", { ticket, revision }),
          rejected: ({ why }) => Program.emit(declaration, "rejected", { why }),
        });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});
