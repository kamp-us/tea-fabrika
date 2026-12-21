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
  applyUpdate,
  startSession,
  Update,
  Ended,
  Harness,
  HarnessFailed,
  NoSession,
  RequestId,
  NoSuchRequest,
  Session,
  SessionId,
  TurnId,
  TurnIdReused,
  UnknownHarness,
} from "./index.ts";

const contract = (service: Agents["Service"]) => {
  type Rule =
    | { readonly _tag: "allow" }
    | { readonly _tag: "reject" }
    | { readonly _tag: "ask"; readonly within: Duration.Duration };
  type Input = {
    readonly harness: string;
    readonly folder: string;
    readonly servers: ReadonlyArray<McpServer>;
    readonly permissions: Rule;
  };
  type Count = { readonly input: number; readonly output: number; readonly cached: number | null };
  expectTypeOf<SessionId>().not.toMatchTypeOf<TurnId>();
  expectTypeOf<Session>().toEqualTypeOf<{
    readonly usage: {
      readonly used: number;
      readonly size: number;
      readonly cost: { readonly amount: number; readonly currency: string } | null;
    } | null;
    readonly last: Ended | null;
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
    (value: Input) => Effect.Effect<Session, UnknownHarness | HarnessFailed>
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
    (opened: Pick<Session, "id" | "harness" | "folder">) => Session
  >();
  expectTypeOf<typeof applyUpdate>().toEqualTypeOf<
    (session: Session, item: Update | Ended) => Session
  >();
  expectTypeOf(service.turn).toEqualTypeOf<
    (
      id: SessionId,
      input: { readonly text: string; readonly id?: TurnId },
    ) => Stream.Stream<Update | Ended, NoSession | HarnessFailed | TurnIdReused, never>
  >();
  expectTypeOf(service.session).toEqualTypeOf<
    (id: SessionId) => Effect.Effect<Session, NoSession>
  >();
  expectTypeOf(service.prompt).toEqualTypeOf<
    (
      id: SessionId,
      turn: { readonly text: string; readonly id?: TurnId },
    ) => Effect.Effect<Ended, NoSession | HarnessFailed | TurnIdReused, never>
  >();
  expectTypeOf(service.cancel).toEqualTypeOf<
    (id: SessionId, turn: TurnId) => Effect.Effect<void, never, never>
  >();
  expectTypeOf(service.close).toEqualTypeOf<(id: SessionId) => Effect.Effect<void>>();
  // @ts-expect-error opening a session requires an explicit permission rule
  return service.open({ harness: "one", folder: "/folder", servers: [] });
};

it("T1 type: the caller chooses a rule and receives only plain session and end values", () => {
  expectTypeOf(contract).toBeFunction();
});
