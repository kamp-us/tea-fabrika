// The local provider: shows each ticket on a board of the project's own, in a file beside the project's.
//
// Its host writes to the board and keeps the board's receipt with the change. So an update that comes again, because the first answer was
// lost, gets that same receipt.
import { Program } from "@kalfa/program";

const { Schema } = Program;
const Positive = Program.PositiveInt;
const Id = Schema.NonEmptyString;
// `sync_log` declares the same four shapes, as a program imports no other file.
const Link = Schema.Struct({ provider: Id, id: Id, address: Id });
const at = { id: Id, ticket: Positive, revision: Positive };
const Update = Schema.TaggedUnion({
  create: { ...at, provider: Id },
  edit: { ...at, link: Link },
  criterion: { ...at, link: Link, criterion: Positive, opening: Positive },
});
const Receipt = Schema.Struct({
  id: Id,
  update: Id,
  revision: Positive,
  link: Link,
  at: Schema.Int,
});
const Why = Schema.TaggedUnion({
  refused: { reason: Schema.Literals(["denied", "unavailable", "invalid"]) },
  different: {},
  unknown: {},
});
/** Something a person wrote at a provider that may answer a question of the project. It names the question and brings no rule of its own. */
export const Candidate = Schema.Struct({
  question: Id,
  /** What was written. Nobody has checked it yet. */
  value: Schema.String,
  link: Link,
  source: Schema.Struct({ message: Id, address: Id }),
  author: Schema.Struct({ site: Id, account: Id }),
});

// Quiet: `sync_log` tells the room what became of a ticket.
const events = {
  synced: Program.say(Schema.Struct({ update: Update, receipt: Receipt }), () => "quiet"),
  failed: Program.say(Schema.Struct({ update: Update, why: Why }), () => "quiet"),
  /** Every provider has this event. Nobody writes on this board, so `local` never sends it. */
  answer: Program.say(Schema.Struct({ candidate: Candidate }), () => "quiet"),
};
export const local = {
  role: "tracker",
  path: [],
  version: "1",
  operation: "apply_local",
  events,
  input: Schema.Struct({
    id: Program.DeliveryId,
    metadata: Program.Metadata,
    update: Update,
  }),
  answer: Schema.TaggedUnion({
    applied: { receipt: Receipt },
    missed: { why: Why },
    /** Nothing is known yet. The same request may be asked again. */
    unavailable: {},
  }),
} as const;
type Answer = typeof local.answer.Type;
export class ApplyLocal extends Program.Service<ApplyLocal, Program.Provider<typeof local>>()(
  "@kalfa/fabrika/tickets/ApplyLocal",
) {}

export const declaration = Program.make("local", {
  args: {},
  inputs: {
    apply: Schema.Struct({ update: Update }).annotate({
      actions: ["apply_local"],
      description: "Save a ticket change on the project's board.",
    }),
  },
  events,
  outputs: {},
  startup: { actions: [] },
  needs: [{ service: ApplyLocal, contract: local }],
});
/** How long it asks for a board it can't reach. After that it says so, and the update comes again later. */
const patience = Program.Duration.toMillis("1 minute");
const now = Program.Clock.currentTimeMillis;
const gaveUp: Answer = { _tag: "missed", why: { _tag: "refused", reason: "unavailable" } };
export const implementation = Program.implement(declaration, {
  inputs: {
    apply: ({ update }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const host = yield* ApplyLocal;
        const end = (yield* now) + patience;
        const { applied, unavailable } = local.answer.guards;
        const ask = () =>
          Program.gen(function* () {
            const answer = yield* host.call({ id, metadata, update });
            return unavailable(answer) && (yield* now) >= end ? gaveUp : answer;
          });
        const result = yield* Program.retryWhile(ask, unavailable);
        yield* applied(result)
          ? Program.emit(declaration, "synced", { update, receipt: result.receipt })
          : Program.emit(declaration, "failed", { update, why: result.why });
      }),
  },
});
