// Hands each saved ticket change to whoever sends it to the provider, and hands it out again until the provider confirms it.
//
// Run it as a step of a script. While nothing is due it stays in one open step, and a new version can only take over between two steps. So
// somebody who starts it by its own line in the start file can't change its version while it is idle. A script gets a new version when the
// script itself starts again.
import { Process, Program, State } from "@kalfa/program";

const { Schema } = Program;
const Positive = Program.PositiveInt;
const Id = Schema.NonEmptyString;
// `sync_log` declares the same `Link` and `Update`, as a program imports no other file.
const Link = Schema.Struct({ provider: Id, id: Id, address: Id });
const at = { id: Id, ticket: Positive, revision: Positive };
const Update = Schema.TaggedUnion({
  create: { ...at, provider: Id },
  edit: { ...at, link: Link },
  criterion: { ...at, link: Link, criterion: Positive, opening: Positive },
});
const Held = Schema.Struct({ ticket: Positive, revision: Positive });
const events = {
  pending: Program.say(Schema.Struct({ update: Update }), () => "quiet"),
  held: Program.say(Held, ({ ticket }) => ({
    _tag: "notice",
    text: "ticket " + ticket + " waits for the provider it was first sent to",
  })),
};
export const pending = {
  role: "tracker",
  path: [],
  version: "1",
  operation: "pending_updates",
  events,
  input: Schema.Struct({
    id: Program.DeliveryId,
    metadata: Program.Metadata,
    /** The held changes this process already reported. */
    told: Schema.Array(Held),
  }),
  answer: Schema.TaggedUnion({
    due: { updates: Schema.Array(Update), held: Schema.Array(Held) },
    failed: Program.refusal,
  }),
} as const;
/** Answers only when a change is due, however long that takes, so waiting saves nothing. */
export class PendingUpdates extends Program.Service<
  PendingUpdates,
  Program.Provider<typeof pending>
>()("@kalfa/fabrika/tickets/PendingUpdates") {}

const told = State.make("told", { schema: Schema.Array(Held), defaultValue: () => [] });
export const declaration = Program.make("pending_updates", {
  args: {},
  inputs: {},
  events,
  outputs: {},
  startup: { actions: [] },
  needs: [{ service: PendingUpdates, contract: pending }],
});
const next = Process.startTimer(0);
export const implementation = Program.implement(declaration, {
  init: () => next,
  inputs: {},
  timeout: () =>
    Program.gen(function* () {
      const { id, metadata } = yield* Program.Step;
      const host = yield* PendingUpdates;
      const before = yield* told;
      const { updates, held } = yield* Program.retryWhile(
        () => host.call({ id, metadata, told: before }),
        pending.answer.guards.failed,
      );
      yield* told.set([...before, ...held]);
      for (const update of updates) yield* Program.emit(declaration, "pending", { update });
      for (const change of held) yield* Program.emit(declaration, "held", change);
      yield* next;
    }),
});
