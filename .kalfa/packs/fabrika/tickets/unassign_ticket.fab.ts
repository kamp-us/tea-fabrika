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
/** The reasons the host gives, as a room shows them. Any other could hold private text, so it is not shown. */
const reasons = new Map([
  ["Request refused", "the request was refused"],
  ["Request changed", "the request changed after it was sent"],
  ["No local ticket", "no such ticket, or this person cannot read it"],
]);
const failure = ({ why }: { readonly why: string }) =>
  ({
    _tag: "step",
    result: "failed",
    text:
      "failed to take the assignee off the ticket: " +
      (reasons.get(why) ?? "the reason is not shown here"),
  }) as const;
const events = {
  unassigned: Program.say(Schema.Struct(numbers).annotate({ final: true }), ({ ticket }) => ({
    _tag: "notice",
    text: "ticket " + ticket + " has no assignee now",
  })),
  changed: Program.say(Schema.Struct(numbers).annotate({ final: true }), ({ ticket }) => ({
    _tag: "step",
    result: "failed",
    text:
      "failed to take the assignee off ticket " + ticket + ": someone else changed the assignee",
  })),
  rejected: Program.say(
    Schema.Struct({ why: Schema.NonEmptyString }).annotate({ final: true }),
    failure,
  ),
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
const call = Tool.make(unassign.operation, {
  parameters: unassign.input,
  success: Result,
  execute: (input) =>
    Program.gen(function* () {
      const provider = yield* UnassignTicket;
      return yield* Program.retryWhile(
        () => provider.call(input),
        unassign.answer.guards.unavailable,
      );
    }),
});
const answer = Schema.NullOr(Result);
const latest = State.make("latest", { schema: answer, defaultValue: () => null });
export const declaration = Program.make("unassign_ticket", {
  args: {},
  events,
  outputs: { answer },
  startup: { actions: [] },
  inputs: {
    unassign: Schema.Struct(field).annotate({
      actions: ["unassign_ticket"],
      description: "Take the assignee off a ticket.",
    }),
  },
  needs: [{ service: UnassignTicket, contract: unassign }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    unassign: (data) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const request = { change: { _tag: "unassign" as const, ...data }, id, metadata };
        const result = yield* call(request);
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
