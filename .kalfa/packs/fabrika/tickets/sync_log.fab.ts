// Records what a provider did with each saved ticket change. A change counts as synced only on the provider's own receipt for it.
import { Program } from "@kalfa/program";

const { Schema } = Program;
const Positive = Program.PositiveInt;
const Id = Schema.NonEmptyString;

/** The outside ticket that shows one project ticket at one provider. `provider` is the id of the provider's process. */
export const Link = Schema.Struct({ provider: Id, id: Id, address: Id });
/** `id` is the request id of the saved change, so an update names one exact content and carries none of it. */
const at = { id: Id, ticket: Positive, revision: Positive };
export const Update = Schema.TaggedUnion({
  create: { ...at, provider: Id },
  edit: { ...at, link: Link },
  criterion: { ...at, link: Link, criterion: Positive, opening: Positive },
});
/** A provider's own record that it applied one update. */
export const Receipt = Schema.Struct({
  id: Id,
  update: Id,
  revision: Positive,
  link: Link,
  at: Schema.Int,
});
export const Why = Schema.TaggedUnion({
  refused: { reason: Schema.Literals(["denied", "unavailable", "invalid"]) },
  /** The provider holds something else under this update's id. */
  different: {},
  /** The provider can't say whether it applied the update. */
  unknown: {},
});

const change = { ticket: Positive, revision: Positive };
const reasons = {
  denied: "the provider refused it",
  invalid: "the provider refused it",
  unavailable: "the provider can't be reached",
};
const because = Why.match({
  refused: ({ reason }) => reasons[reason],
  different: () =>
    "the provider has something else. The ticket stays as it is here, and its later changes are not sent",
  unknown: () => "nobody can say whether it was applied",
});
const events = {
  confirmed: Program.say(Schema.Struct(change), ({ ticket }) => ({
    _tag: "notice",
    text: "synced ticket " + ticket,
  })),
  outstanding: Program.say(Schema.Struct({ ...change, why: Why }), ({ ticket, why }) => ({
    _tag: "step",
    result: "failed",
    text: "failed to sync ticket " + ticket + ": " + because(why),
  })),
  rejected: Program.say(Schema.Struct({ why: Program.NonBlankString }), () => ({
    _tag: "step",
    result: "failed",
    text: "failed to record the sync: the provider answered for a different change",
  })),
};
const told = {
  confirmed: events.confirmed.fields,
  outstanding: events.outstanding.fields,
  rejected: events.rejected.fields,
};
export const log = {
  role: "tracker",
  path: [],
  version: "1",
  operation: "sync_log",
  events,
  input: Schema.Struct({
    id: Program.DeliveryId,
    metadata: Program.Metadata,
    answer: Schema.TaggedUnion({
      confirm: { update: Update, receipt: Receipt },
      record_failure: { update: Update, why: Why },
    }),
  }),
  answer: Schema.TaggedUnion({
    ...told,
    /** The project already knows this, so nobody is told twice. */
    again: {},
    unavailable: {},
  }),
} as const;
type Answer = (typeof log.input.Type)["answer"];
export class SyncLog extends Program.Service<SyncLog, Program.Provider<typeof log>>()(
  "@kalfa/fabrika/tickets/SyncLog",
) {}

const Told = Schema.TaggedUnion(told);
const { confirm, record_failure } = log.input.fields.answer.cases;
const { _tag: _confirm, ...confirming } = confirm.fields;
const { _tag: _failure, ...failing } = record_failure.fields;
export const declaration = Program.make("sync_log", {
  args: {},
  inputs: {
    confirm: Schema.Struct(confirming).annotate({
      actions: ["sync_log"],
      description: "Record that a ticket is synced.",
    }),
    record_failure: Schema.Struct(failing).annotate({
      actions: ["sync_log"],
      description: "Record that a ticket could not be synced.",
    }),
  },
  events,
  outputs: {},
  startup: { actions: [] },
  needs: [{ service: SyncLog, contract: log }],
});
const save = (answer: Answer) =>
  Program.gen(function* () {
    const { id, metadata } = yield* Program.Step;
    const host = yield* SyncLog;
    const result = yield* Program.retryWhile(
      () => host.call({ id, metadata, answer }),
      log.answer.guards.unavailable,
    );
    if (log.answer.guards.again(result)) return;
    yield* Told.match(result, {
      confirmed: ({ ticket, revision }) =>
        Program.emit(declaration, "confirmed", { ticket, revision }),
      outstanding: ({ ticket, revision, why }) =>
        Program.emit(declaration, "outstanding", { ticket, revision, why }),
      rejected: ({ why }) => Program.emit(declaration, "rejected", { why }),
    });
  });
export const implementation = Program.implement(declaration, {
  inputs: {
    confirm: (data) => save({ _tag: "confirm", ...data }),
    record_failure: (data) => save({ _tag: "record_failure", ...data }),
  },
});
