import { Program, State, Tool } from "@kalfa/program";

const { Schema } = Program;
const Positive = Program.PositiveInt;
const Id = Schema.NonEmptyString;
const Person = Schema.TaggedUnion({ human: { id: Id }, agent: { id: Id, owner: Id } });
const delivery = { id: Program.DeliveryId, metadata: Program.Metadata };
const numbers = { ticket: Positive, revision: Positive };
const field = {
  ticket: Positive,
  expected: Schema.Struct({ assignmentVersion: Positive, assignee: Schema.optionalKey(Person) }),
};
const events = {
  unassigned: Schema.Struct(numbers).annotate({ final: true }),
  changed: Schema.Struct(numbers).annotate({ final: true }),
  rejected: Schema.Struct({ why: Schema.NonEmptyString }).annotate({ final: true }),
};
const results = { unassigned: numbers, changed: numbers, rejected: events.rejected.fields };
const Result = Schema.TaggedUnion(results);
export const unassign = {
  role: "tracker",
  path: [],
  operation: "unassign_ticket",
  version: "1",
  events,
  input: Schema.Struct({ ...delivery, change: Schema.TaggedStruct("unassign", field) }),
  answer: Schema.TaggedUnion({ ...results, unavailable: {} }),
} as const;
export class UnassignTicket extends Program.Service<
  UnassignTicket,
  Program.Provider<typeof unassign>
>()("@kalfa/fabrika/tickets/UnassignTicket") {}
const answer = Schema.NullOr(Result);
const latest = State.make("latest", { schema: answer, defaultValue: () => null });
export const declaration = Program.make("unassign_ticket", {
  args: {},
  events,
  outputs: { answer },
  startup: { actions: [] },
  inputs: { unassign: Schema.Struct(field).annotate({ actions: ["unassign_ticket"] }) },
  needs: [{ service: UnassignTicket, contract: unassign }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    unassign: (data) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const provider = yield* UnassignTicket;
        const attempt = Tool.make(unassign.operation, {
          parameters: unassign.input,
          success: unassign.answer,
          execute: (input) => provider.call(input),
        });
        const request = { change: { _tag: "unassign" as const, ...data }, id, metadata };
        const result = yield* Program.retryWhile(
          () => attempt(request),
          unassign.answer.guards.unavailable,
        );
        yield* latest.set(result);
        yield* Result.match(result, {
          unassigned: ({ ticket, revision }) =>
            Program.emit(declaration, "unassigned", { ticket, revision }),
          changed: ({ ticket, revision }) =>
            Program.emit(declaration, "changed", { ticket, revision }),
          rejected: ({ why }) => Program.emit(declaration, "rejected", { why }),
        });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});
