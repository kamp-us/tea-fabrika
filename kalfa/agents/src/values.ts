import type {
  McpServer,
  PermissionOption,
  RequestPermissionRequest,
  SessionUpdate,
} from "@agentclientprotocol/sdk";
import { Match, Schema, type Effect, type Scope } from "effect";
import type { ChildProcessSpawner } from "effect/process";

import * as Options from "./internal/options.ts";

export const SessionId = Schema.NonEmptyString.pipe(Schema.brand("@kalfa/agents/SessionId"));
export type SessionId = typeof SessionId.Type;
export const TurnId = Schema.NonEmptyString.pipe(Schema.brand("@kalfa/agents/TurnId"));
export type TurnId = typeof TurnId.Type;

export const RequestId = Schema.NonEmptyString.pipe(Schema.brand("@kalfa/agents/RequestId"));
export type RequestId = typeof RequestId.Type;

export const Permissions = Schema.TaggedUnion({
  allow: {},
  reject: {},
  ask: { within: Schema.DurationFromMillis },
});
export type Permissions = typeof Permissions.Type;

export interface Selection {
  readonly model?: string;
  readonly effort?: string;
}

export interface Open extends Selection {
  readonly harness: string;
  readonly folder: string;
  readonly servers: ReadonlyArray<McpServer>;
  readonly permissions: Permissions;
  /** What the session is told before any prompt, behind the harness's own instructions. The harness does not keep it, so give it at each reopening too. */
  readonly systemPrompt?: string;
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

export const PermissionAnswered = Schema.TaggedStruct("permission_answered", {
  turn: TurnId,
  request: RequestId,
  toolCallId: Schema.String,
  answerer: Schema.Literals(["session", "sender", "harness"]),
  reason: Schema.Literals(["rule", "reply", "timeout", "cancel", "withdrawn", "ended", "close"]),
  reply: Schema.Literals(["allow", "reject", "cancelled"]),
  optionId: Schema.NullOr(Schema.String),
});

export type Update =
  | typeof PermissionAnswered.Type
  | {
      readonly _tag: "permission_request";
      readonly turn: TurnId;
      readonly request: RequestId;
      readonly toolCall: RequestPermissionRequest["toolCall"];
      readonly options: ReadonlyArray<PermissionOption>;
    }
  | {
      readonly _tag: "update";
      readonly turn: TurnId;
      readonly update: SessionUpdate;
    };

// ACP's wideInt accepts whole numbers beyond Schema.Natural's safe integer limit.
const ContextCount = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isMultipleOf(1));

const Usage = Schema.Struct({
  used: ContextCount,
  size: ContextCount,
  cost: Schema.NullOr(Schema.Struct({ amount: Schema.Finite, currency: Schema.String })),
});

const Choice = Schema.Struct({
  typed: Schema.NullOr(Schema.String),
  resolved: Schema.NullOr(Schema.String),
});

const Sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

export const Session = Schema.Struct({
  model: Choice,
  effort: Choice,
  id: SessionId,
  remote: Schema.NonEmptyString,
  permissions: Schema.toCodecJson(Schema.toType(Permissions)),
  serversHash: Sha256,
  /** Of the text it was opened with. A session without one has no such key. */
  systemPromptHash: Schema.optionalKey(Sha256),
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
  remote,
  permissions,
  serversHash,
  systemPromptHash,
}: Pick<
  Session,
  "id" | "harness" | "folder" | "remote" | "permissions" | "serversHash" | "systemPromptHash"
>): Session =>
  Session.make({
    id,
    harness,
    folder,
    remote,
    permissions,
    serversHash,
    ...(systemPromptHash === undefined ? {} : { systemPromptHash }),
    usage: null,
    last: null,
    model: { typed: null, resolved: null },
    effort: { typed: null, resolved: null },
  });

/** ACP reports cumulative session cost. A new report replaces the whole snapshot. */
export const applyUpdate = (session: Session, item: Update | Ended): Session =>
  Match.valueTags(item, {
    permission_request: () => session,
    permission_answered: () => session,
    ended: (last) => ({ ...session, last }),
    update: ({ update }) => {
      if (update.sessionUpdate === "config_option_update")
        return Options.resolve(session, Options.offers(update.configOptions));
      if (update.sessionUpdate !== "usage_update") return session;
      const { used, size, cost } = update;
      return {
        ...session,
        usage: { used, size, cost: cost ? { amount: cost.amount, currency: cost.currency } : null },
      };
    },
  });

export class CannotReopen extends Schema.TaggedError<CannotReopen>()("CannotReopen", {}) {}
export class ServersDiffer extends Schema.TaggedError<ServersDiffer>()("ServersDiffer", {}) {}
/** The harness does not say that it takes a text before the first prompt. */
export class SystemPromptUnsupported extends Schema.TaggedError<SystemPromptUnsupported>()(
  "SystemPromptUnsupported",
  {},
) {}
/** The session was opened with another text, or with none. */
export class SystemPromptDiffers extends Schema.TaggedError<SystemPromptDiffers>()(
  "SystemPromptDiffers",
  {},
) {}
export class SignedOut extends Schema.TaggedError<SignedOut>()("SignedOut", {}) {}
export class UnknownHarness extends Schema.TaggedError<UnknownHarness>()("UnknownHarness", {}) {}
export class NoSuchRequest extends Schema.TaggedError<NoSuchRequest>()("NoSuchRequest", {}) {}
export class TurnIdReused extends Schema.TaggedError<TurnIdReused>()("TurnIdReused", {}) {}
export class NotOffered extends Schema.TaggedError<NotOffered>()("NotOffered", {
  option: Schema.Literals(["model", "effort"]),
}) {}
export class NoSession extends Schema.TaggedError<NoSession>()("NoSession", {}) {}

// SDK and schema errors can print the prompt or server data in a failed span.
// Agents cannot depend on Diagnostics, so retain only the failed operation.
export class HarnessFailed extends Schema.TaggedError<HarnessFailed>()("HarnessFailed", {
  operation: Schema.Literals(["start", "initialize", "open", "reopen", "set", "prompt"]),
}) {}

/** One dedicated pair of streams per session, owned by the supplied scope. */
export interface Harness {
  /** Some harnesses also offer a once option that stops the whole turn. */
  readonly cancels?: ReadonlyArray<string>;
  readonly start: (folder: string) => Effect.Effect<
    {
      readonly input: ReadableStream<Uint8Array>;
      readonly output: WritableStream<Uint8Array>;
    },
    HarnessFailed,
    Scope.Scope | ChildProcessSpawner.ChildProcessSpawner
  >;
}
