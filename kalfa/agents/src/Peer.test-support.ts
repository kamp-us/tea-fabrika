import type { RequestPermissionRequest, SessionUpdate } from "@agentclientprotocol/sdk";
import { Deferred, Duration, Effect, Layer, Queue, Schema } from "effect";
import { ChildProcessSpawner } from "effect/process";

import {
  Agents,
  HarnessFailed,
  type Harness,
  type Open,
  type StopReason,
  type Tokens,
} from "./index.ts";

export const reasons: ReadonlyArray<StopReason> = [
  "end_turn",
  "max_tokens",
  "max_turn_requests",
  "refusal",
  "cancelled",
];

export const draw = {
  n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
  text: Schema.String,
};

export const options = (n: number, harness = "first"): Open => ({
  harness,
  folder: `/folder-${n}`,
  servers: [
    {
      name: "local",
      command: "/tool",
      args: [`arg-${n}`],
      env: [{ name: "ENV", value: `env-${n}` }],
    },
    {
      name: "http",
      type: "http",
      url: "https://example.invalid",
      headers: [{ name: "marker", value: `http-${n}` }],
    },
    {
      name: "sse",
      type: "sse",
      url: "https://example.invalid/stream",
      headers: [{ name: "marker", value: `sse-${n}` }],
    },
  ],
  permissions: { _tag: "ask", within: Duration.millis(n) },
});

export const layer = (rows: Readonly<Record<string, Harness>>) =>
  Agents.layer(rows).pipe(
    Layer.provide(
      Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() => Effect.die("unexpected spawn")),
      ),
    ),
  );

export const reports = (n: number): ReadonlyArray<{ fields: object; tokens: Tokens | null }> => {
  const counts = { inputTokens: n + 2, outputTokens: n + 1, totalTokens: 2 * n + 3 };
  const tokens = { input: n + 2, output: n + 1, cached: null };
  return [
    { fields: {}, tokens: null },
    { fields: { usage: null }, tokens: null },
    {
      fields: { usage: { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0, totalTokens: 0 } },
      tokens: { input: 0, output: 0, cached: 0 },
    },
    { fields: { usage: counts }, tokens },
    { fields: { usage: { ...counts, cachedReadTokens: null } }, tokens },
    ...[0, n].map((cached) => ({
      fields: { usage: { ...counts, cachedReadTokens: cached } },
      tokens: { ...tokens, cached },
    })),
  ];
};

const Frame = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      jsonrpc: Schema.Literal("2.0"),
      id: Schema.Union([Schema.Number, Schema.String]),
      result: Schema.Unknown,
    }),
    Schema.Struct({
      jsonrpc: Schema.Literal("2.0"),
      id: Schema.Union([Schema.Number, Schema.String]),
      error: Schema.Unknown,
    }),
    Schema.Struct({
      jsonrpc: Schema.Literal("2.0"),
      id: Schema.optionalKey(Schema.Union([Schema.Number, Schema.String])),
      method: Schema.String,
      params: Schema.Unknown,
    }),
  ]),
);

type Reply = object | null | "reject" | "eof";
export interface Wire {
  readonly responses: Queue.Dequeue<Exclude<typeof Frame.Type, { method: string }>>;
  request(
    id: string | number,
    params: Omit<RequestPermissionRequest, "sessionId">,
    sessionId?: string,
  ): void;
  withdraw(requestId: string | number): void;
  notify(update: SessionUpdate, sessionId?: string): void;
  reject(code: number): void;
  respond(reply: Reply): void;
  /** Send one line as written. It is given the id of the request it may answer. */
  raw(line: (id: string | number) => string): void;
}
type Exchange = (wire: Wire) => void;

/** The reader controls when each notification and the final response arrive. */
export const hold = () => {
  const pending = Deferred.makeUnsafe<Wire>();
  const receive: Exchange = (wire) => {
    Deferred.doneUnsafe(pending, Effect.succeed(wire));
  };
  return { receive, wire: Deferred.await(pending) };
};

/** Observe the wire independently. Every open gets its own reader, even for identical remote ids. */
export const peer = (
  n: number,
  replies: ReadonlyArray<Reply | "wait" | Exchange> = [],
  rejectNotification = false,
) => {
  const calls: Array<{ method: string; params: unknown }> = [];
  const notifications: Array<{ method: string; params: unknown }> = [];
  const started: string[] = [];
  const released: string[] = [];
  const cancelled: string[] = [];
  const waiting = Deferred.makeUnsafe<void>();
  const remote = `remote-${n}`;
  const row: Harness = {
    start: Effect.fnUntraced(function* (folder) {
      started.push(folder);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          released.push(folder);
        }),
      );
      const responses = yield* Queue.unbounded<Exclude<typeof Frame.Type, { method: string }>>();
      let index = 0;
      let reader: ReadableStreamDefaultController<Uint8Array>;
      const input = new ReadableStream<Uint8Array>({
        start(controller) {
          reader = controller;
        },
        cancel() {
          cancelled.push(folder);
        },
      });
      const output = new WritableStream<Uint8Array>({
        write(bytes) {
          const frame = Schema.decodeUnknownSync(Frame)(new TextDecoder().decode(bytes));
          if (!("method" in frame)) {
            Queue.offerUnsafe(responses, frame);
            return;
          }
          const { id, method, params } = frame;
          if (id === undefined) {
            notifications.push({ method, params });
            if (rejectNotification) throw new Error(`failure-${n}`);
            return;
          }
          calls.push({ method, params });
          const reply = replies[index++];
          if (reply === "wait") {
            Deferred.doneUnsafe(waiting, Effect.void);
            return;
          }
          const line = (text: string) => reader.enqueue(new TextEncoder().encode(text + "\n"));
          const send = (frame: object) => line(JSON.stringify({ jsonrpc: "2.0", ...frame }));
          const respond = (result: Reply) => {
            if (result === "eof") return reader.close();
            if (result === "reject") send({ id, error: { code: -32603, message: `failure-${n}` } });
            else send({ id, result });
          };
          if (typeof reply !== "function") return respond(reply === undefined ? "reject" : reply);
          reply({
            reject: (code: number) =>
              send({
                id,
                error: { code, message: `failure-${n}`, data: { detail: `detail-${n}` } },
              }),
            respond,
            raw: (write) => line(write(id)),
            responses,
            request: (
              id: string | number,
              params: Omit<RequestPermissionRequest, "sessionId">,
              sessionId = remote,
            ) =>
              send({ id, method: "session/request_permission", params: { ...params, sessionId } }),
            withdraw: (requestId: string | number) =>
              send({ method: "$/cancel_request", params: { requestId } }),
            notify: (update: SessionUpdate, sessionId = remote) =>
              send({ method: "session/update", params: { sessionId, update } }),
          });
        },
      });

      return { input, output };
    }),
  };
  return {
    row,
    calls,
    notifications,
    started,
    released,
    cancelled,
    remote,
    waiting: Deferred.await(waiting),
  };
};

export const handshake = (n: number) => [
  { protocolVersion: 1 },
  { sessionId: `remote-${n}`, _meta: { title: `title-${n}` } },
];

export const refused: Harness = {
  start: () => Effect.fail(new HarnessFailed({ operation: "start" })),
};
