import type { McpServer } from "@agentclientprotocol/sdk";
import { Schema, type Effect, type Scope } from "effect";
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

export const Session = Schema.Struct({
  id: SessionId,
  harness: Schema.String,
  folder: Schema.String,
});
export type Session = typeof Session.Type;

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

export class UnknownHarness extends Schema.TaggedError<UnknownHarness>()("UnknownHarness", {}) {}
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
