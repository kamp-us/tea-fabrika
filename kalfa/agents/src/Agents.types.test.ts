import type {
  McpServer,
  PermissionOption,
  RequestPermissionRequest,
  SessionUpdate,
} from "@agentclientprotocol/sdk";
import { expectTypeOf, it } from "@effect/vitest";
import type { Duration, Effect, Layer, Scope, Stream } from "effect";
import type { ChildProcessSpawner } from "effect/process";

import type {
  Agents,
  CannotReopen,
  ServersDiffer,
  SignedOut,
  applyUpdate,
  startSession,
  Update,
  Ended,
  Harness,
  HarnessFailed,
  NoSession,
  NotOffered,
  RequestId,
  NoSuchRequest,
  Session,
  SessionId,
  SystemPromptDiffers,
  SystemPromptUnsupported,
  TurnId,
  TurnIdReused,
  UnknownHarness,
} from "./index.ts";

const contract = (service: Agents["Service"], saved: Session) => {
  type Rule =
    | { readonly _tag: "allow" }
    | { readonly _tag: "reject" }
    | { readonly _tag: "ask"; readonly within: Duration.Duration };
  type Input = {
    readonly harness: string;
    readonly folder: string;
    readonly servers: ReadonlyArray<McpServer>;
    readonly permissions: Rule;
    readonly systemPrompt?: string;
    readonly model?: string;
    readonly effort?: string;
  };
  type Choice = { readonly typed: string | null; readonly resolved: string | null };
  type Count = { readonly input: number; readonly output: number; readonly cached: number | null };
  expectTypeOf<SessionId>().not.toMatchTypeOf<TurnId>();
  expectTypeOf<Session>().toEqualTypeOf<{
    readonly model: Choice;
    readonly effort: Choice;
    readonly usage: {
      readonly used: number;
      readonly size: number;
      readonly cost: { readonly amount: number; readonly currency: string } | null;
    } | null;
    readonly last: Ended | null;
    readonly remote: string;
    readonly permissions: Rule;
    readonly serversHash: string;
    readonly systemPromptHash?: string;
    readonly id: SessionId;
    readonly harness: string;
    readonly folder: string;
  }>();
  expectTypeOf<Ended>().toEqualTypeOf<{
    readonly _tag: "ended";
    readonly turn: TurnId;
    readonly reason: "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled";
    readonly answer: null;
    readonly usage: { readonly tokens: Count | null };
  }>();
  expectTypeOf<Harness["start"]>().toEqualTypeOf<
    (folder: string) => Effect.Effect<
      {
        readonly input: ReadableStream<Uint8Array>;
        readonly output: WritableStream<Uint8Array>;
      },
      HarnessFailed,
      Scope.Scope | ChildProcessSpawner.ChildProcessSpawner
    >
  >();
  expectTypeOf<typeof Agents.layer>().toEqualTypeOf<
    (
      rows: Readonly<Record<string, Harness>>,
    ) => Layer.Layer<Agents, never, ChildProcessSpawner.ChildProcessSpawner>
  >();
  expectTypeOf(service.open).toEqualTypeOf<
    (
      value: Input,
    ) => Effect.Effect<
      Session,
      UnknownHarness | SystemPromptUnsupported | SignedOut | NotOffered | HarnessFailed
    >
  >();
  expectTypeOf(service.reopen).toEqualTypeOf<
    (
      session: Session,
      again: Pick<Input, "servers" | "systemPrompt">,
    ) => Effect.Effect<
      Session,
      | CannotReopen
      | ServersDiffer
      | SystemPromptDiffers
      | SystemPromptUnsupported
      | SignedOut
      | NotOffered
      | HarnessFailed
    >
  >();
  // @ts-expect-error reopen needs the lent servers, even for an empty list
  void service.reopen(saved);
  // @ts-expect-error an empty options object does not supply servers
  void service.reopen(saved, {});
  expectTypeOf(service.set).toEqualTypeOf<
    (
      id: SessionId,
      to: Pick<Input, "model" | "effort">,
    ) => Effect.Effect<Session, NoSession | NotOffered | HarnessFailed>
  >();
  expectTypeOf<NotOffered["option"]>().toEqualTypeOf<"model" | "effort">();
  expectTypeOf<NotOffered["_tag"]>().toEqualTypeOf<"NotOffered">();
  expectTypeOf<HarnessFailed["operation"]>().toEqualTypeOf<
    "start" | "initialize" | "open" | "reopen" | "prompt" | "set"
  >();
  expectTypeOf<SessionId>().not.toMatchTypeOf<RequestId>();
  expectTypeOf<TurnId>().not.toMatchTypeOf<RequestId>();
  expectTypeOf<string>().not.toMatchTypeOf<RequestId>();
  expectTypeOf(service.answer).toEqualTypeOf<
    (
      session: SessionId,
      request: RequestId,
      reply: "allow" | "reject",
    ) => Effect.Effect<void, NoSuchRequest>
  >();
  expectTypeOf<Harness["cancels"]>().toEqualTypeOf<ReadonlyArray<string> | undefined>();
  expectTypeOf<Update>().toEqualTypeOf<
    | {
        readonly _tag: "permission_request";
        readonly turn: TurnId;
        readonly request: RequestId;
        readonly toolCall: RequestPermissionRequest["toolCall"];
        readonly options: ReadonlyArray<PermissionOption>;
      }
    | {
        readonly _tag: "permission_answered";
        readonly turn: TurnId;
        readonly request: RequestId;
        readonly toolCallId: string;
        readonly answerer: "session" | "sender" | "harness";
        readonly reason: "rule" | "reply" | "timeout" | "cancel" | "withdrawn" | "ended" | "close";
        readonly reply: "allow" | "reject" | "cancelled";
        readonly optionId: string | null;
      }
    | {
        readonly _tag: "update";
        readonly turn: TurnId;
        readonly update: SessionUpdate;
      }
  >();
  expectTypeOf<typeof startSession>().toEqualTypeOf<
    (
      opened: Pick<
        Session,
        "id" | "harness" | "folder" | "remote" | "permissions" | "serversHash" | "systemPromptHash"
      >,
    ) => Session
  >();
  expectTypeOf<typeof applyUpdate>().toEqualTypeOf<
    (session: Session, item: Update | Ended) => Session
  >();
  expectTypeOf(service.turn).toEqualTypeOf<
    (
      id: SessionId,
      input: { readonly text: string; readonly id?: TurnId },
    ) => Stream.Stream<Update | Ended, NoSession | SignedOut | HarnessFailed | TurnIdReused, never>
  >();
  expectTypeOf(service.session).toEqualTypeOf<
    (id: SessionId) => Effect.Effect<Session, NoSession>
  >();
  expectTypeOf(service.prompt).toEqualTypeOf<
    (
      id: SessionId,
      turn: { readonly text: string; readonly id?: TurnId },
    ) => Effect.Effect<Ended, NoSession | SignedOut | HarnessFailed | TurnIdReused, never>
  >();
  expectTypeOf(service.cancel).toEqualTypeOf<
    (id: SessionId, turn: TurnId) => Effect.Effect<void, never, never>
  >();
  expectTypeOf(service.close).toEqualTypeOf<(id: SessionId) => Effect.Effect<void>>();
  // @ts-expect-error opening a session requires an explicit permission rule
  return service.open({ harness: "one", folder: "/folder", servers: [] });
};

it("T1 R1 type: opening and reopening require explicit servers and return plain sessions", () => {
  expectTypeOf(contract).toBeFunction();
});
