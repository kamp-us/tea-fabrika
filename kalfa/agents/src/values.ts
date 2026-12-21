import type { McpServer, SessionUpdate } from "@agentclientprotocol/sdk";
import { Match, Schema, type Effect, type Scope } from "effect";
import type { ChildProcessSpawner } from "effect/process";

export const SessionId = Schema.NonEmptyString.pipe(Schema.brand("@kalfa/agents/SessionId"));
export type SessionId = typeof SessionId.Type;
export const TurnId = Schema.NonEmptyString.pipe(Schema.brand("@kalfa/agents/TurnId"));
export type TurnId = typeof TurnId.Type;

export const Permissions = Schema.TaggedUnion({
  allow: {},
  reject: {},
  ask: { within: Schema.DurationFromMillis },
});
export type Permissions = typeof Permissions.Type;

export interface Open {
  readonly harness: string;
  readonly folder: string;
  readonly servers: ReadonlyArray<McpServer>;
  readonly permissions: Permissions;
}

/** A missing count says nothing about how many tokens the turn used. */
export const Tokens = Schema.Struct({
  input: Schema.Natural,
  output: Schema.Natural,
  cached: Schema.NullOr(Schema.Natural),
});
export type Tokens = typeof Tokens.Type;

export const StopReason = Schema.Literals([
  "end_turn",
  "max_tokens",
  "max_turn_requests",
  "refusal",
  "cancelled",
]);
export type StopReason = typeof StopReason.Type;
export const Ended = Schema.TaggedStruct("ended", {
  turn: TurnId,
  reason: StopReason,
  answer: Schema.Null,
  usage: Schema.Struct({ tokens: Schema.NullOr(Tokens) }),
});
export type Ended = typeof Ended.Type;

export interface Update {
  readonly _tag: "update";
  readonly turn: TurnId;
  readonly update: SessionUpdate;
}

// ACP's wideInt accepts whole numbers beyond Schema.Natural's safe integer limit.
const ContextCount = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isMultipleOf(1));

const Usage = Schema.Struct({
  used: ContextCount,
  size: ContextCount,
  cost: Schema.NullOr(Schema.Struct({ amount: Schema.Finite, currency: Schema.String })),
});

export const Session = Schema.Struct({
  id: SessionId,
  harness: Schema.String,
  folder: Schema.String,
  usage: Schema.NullOr(Usage),
  last: Schema.NullOr(Ended),
});
export type Session = typeof Session.Type;

export const startSession = ({
  id,
  harness,
  folder,
}: Pick<Session, "id" | "harness" | "folder">): Session =>
  Session.make({ id, harness, folder, usage: null, last: null });

/** ACP reports cumulative session cost. A new report replaces the whole snapshot. */
export const applyUpdate = (session: Session, item: Update | Ended): Session =>
  Match.valueTags(item, {
    ended: (last) => ({ ...session, last }),
    update: ({ update }) => {
      if (update.sessionUpdate !== "usage_update") return session;
      const { used, size, cost } = update;
      return {
        ...session,
        usage: { used, size, cost: cost ? { amount: cost.amount, currency: cost.currency } : null },
      };
    },
  });

export class UnknownHarness extends Schema.TaggedError<UnknownHarness>()("UnknownHarness", {}) {}
export class TurnIdReused extends Schema.TaggedError<TurnIdReused>()("TurnIdReused", {}) {}
export class NoSession extends Schema.TaggedError<NoSession>()("NoSession", {}) {}

// SDK and schema errors can print the prompt or server data in a failed span.
// Agents cannot depend on Diagnostics, so retain only the failed operation.
export class HarnessFailed extends Schema.TaggedError<HarnessFailed>()("HarnessFailed", {
  operation: Schema.Literals(["start", "initialize", "open", "prompt"]),
}) {}

/** One dedicated pair of streams per session, owned by the supplied scope. */
export interface Harness {
  readonly start: (folder: string) => Effect.Effect<
    {
      readonly input: ReadableStream<Uint8Array>;
      readonly output: WritableStream<Uint8Array>;
    },
    HarnessFailed,
    Scope.Scope | ChildProcessSpawner.ChildProcessSpawner
  >;
}
