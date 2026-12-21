import {
  client,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  type SessionNotification,
  type SessionUpdate,
} from "@agentclientprotocol/sdk";
import {
  type Cause,
  Deferred,
  Effect,
  Fiber,
  Option,
  Queue,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import { SecureRandom } from "effect/crypto";

import {
  Ended,
  type Harness,
  HarnessFailed,
  NoSession,
  type RequestId,
  type Update,
  type Open,
  type SessionId,
  StopReason,
  TurnId,
} from "../values.ts";
import * as Permission from "./permissions.ts";

const Initialized = Schema.Struct({ protocolVersion: Schema.Literal(PROTOCOL_VERSION) });
const Opened = Schema.Struct({ sessionId: Schema.NonEmptyString });
// Only these per-turn counts come from outside the stable protocol.
const Reply = Schema.Struct({
  stopReason: StopReason,
  usage: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        inputTokens: Schema.Natural,
        outputTokens: Schema.Natural,
        cachedReadTokens: Schema.optionalKey(Schema.NullOr(Schema.Natural)),
      }),
    ),
  ),
});

const request = <S extends Schema.ConstraintDecoder<unknown>>(
  operation: HarnessFailed["operation"],
  schema: S,
  send: () => Promise<unknown>,
) => {
  const failed = () => new HarnessFailed({ operation });
  return Effect.tryPromise({ try: send, catch: failed }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(schema)),
    Effect.mapError(failed),
  );
};

const ended = (turn: TurnId, { stopReason, usage }: typeof Reply.Type): Ended =>
  Ended.make({
    turn,
    reason: stopReason,
    answer: null,
    usage: {
      tokens: usage
        ? {
            input: usage.inputTokens,
            output: usage.outputTokens,
            cached: usage.cachedReadTokens ?? null,
          }
        : null,
    },
  });

/** One child per tool id, including calls completed in their first update. */
const tools = () => {
  const calls = new Map<string, Effect.Effect<void>>();
  const observe = Effect.fnUntraced(function* (update: SessionUpdate) {
    if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return;
    const { toolCallId, status } = update;
    if (update.sessionUpdate === "tool_call" && !calls.has(toolCallId)) {
      const done = yield* Deferred.make<void>();
      const child = yield* Deferred.await(done).pipe(
        Effect.withSpan("agents.tool", {
          attributes: {
            "gen_ai.operation.name": "execute_tool",
            "gen_ai.tool.call.id": toolCallId,
          },
        }),
        Effect.forkChild({ startImmediately: true }),
      );
      calls.set(toolCallId, Effect.andThen(Deferred.succeed(done, undefined), Fiber.join(child)));
    }
    if (status === "completed" || status === "failed") {
      const finish = calls.get(toolCallId);
      if (finish) {
        yield* finish;
        calls.set(toolCallId, Effect.void);
      }
    }
  });
  const finish = Effect.suspend(() => Effect.all(calls.values(), { discard: true }));
  return { observe, finish };
};

export const connect = Effect.fnUntraced(function* (row: Harness, value: Open, id: SessionId) {
  const rule = value.permissions;
  const { input, output } = yield* row.start(value.folder);
  let receive: ((params: SessionNotification) => void) | undefined;
  let active:
    | {
        readonly turn: TurnId;
        readonly sessionId: string;
        readonly permissions: Effect.Success<ReturnType<typeof Permission.make>>;
        readonly notify: () => Promise<void>;
      }
    | undefined;
  let closed = false;
  const { agent } = yield* Effect.acquireRelease(
    Effect.try({
      try: () =>
        client()
          .onRequest(methods.client.session.requestPermission, ({ params, signal }) =>
            active && params.sessionId === active.sessionId
              ? active.permissions.receive(params, signal)
              : Permission.cancelled,
          )
          .onNotification(methods.client.session.update, ({ params }) => receive?.(params))
          .connect(ndJsonStream(output, input)),
      catch: () => new HarnessFailed({ operation: "start" }),
    }),
    (connection) =>
      Effect.sync(() => {
        closed = true;
        active?.permissions.finish("close");
        active = undefined;
        connection.close();
      }),
  );
  yield* request("initialize", Initialized, () =>
    agent.request(methods.agent.initialize, { protocolVersion: PROTOCOL_VERSION }),
  );
  const { sessionId } = yield* request("open", Opened, () =>
    agent.request(methods.agent.session.new, {
      cwd: value.folder,
      mcpServers: [...value.servers],
    }),
  );

  // ACP routes by session alone. A reader can leave while its request is still on the wire.
  const gate = yield* Semaphore.make(1);
  let pending = Promise.resolve();

  // Claim and enqueue together. A late cancel must never reach a successor.
  const takeCancel = (turn: TurnId) => {
    if (closed || active?.turn !== turn) return;
    const current = active;
    active = undefined;
    current.permissions.finish("cancel");
    // A failed write shuts down the SDK connection and rejects the pending prompt.
    return current.notify().catch(() => undefined);
  };
  const answer = (request: RequestId, reply: "allow" | "reject") =>
    active?.permissions.answer(request, reply) ?? false;
  const cancel = (turn: TurnId) => Effect.promise(() => takeCancel(turn) ?? Promise.resolve());

  const run = Effect.fn("agents.turn")(function* (
    text: string,
    publish: (item: Update | Ended) => void,
  ) {
    const turn = TurnId.make(SecureRandom.uuidV4Unsafe());
    yield* Effect.annotateCurrentSpan({
      "gen_ai.operation.name": "invoke_agent",
      "gen_ai.conversation.id": id,
      "kalfa.agents.turn.id": turn,
    });
    const inbox = yield* Queue.unbounded<Update, Cause.Done>();
    const offer = (item: Update) => {
      Queue.offerUnsafe(inbox, item);
    };
    const permissions = yield* Permission.make(turn, rule, row.cancels, offer);
    const result = yield* Deferred.make<unknown, HarnessFailed>();
    const calls = tools();
    const span = yield* Effect.option(Effect.currentSpan);
    const settle = (reply: Effect.Effect<unknown, HarnessFailed>) => {
      active = undefined;
      receive = undefined;
      permissions.finish("ended");
      Deferred.doneUnsafe(result, reply);
      Queue.endUnsafe(inbox);
    };
    // Install cleanup before dispatch, even if the reader leaves before the first update.
    yield* Effect.suspend(() => {
      if (closed) return new NoSession();
      receive = (params) => {
        if (params.sessionId === sessionId) offer({ _tag: "update", turn, update: params.update });
      };
      active = {
        turn,
        sessionId,
        permissions,
        notify: () => {
          if (Option.isSome(span)) span.value.attribute("kalfa.agents.cancel_requested", true);
          return agent.notify(methods.agent.session.cancel, { sessionId });
        },
      };
      pending = agent
        .request(methods.agent.session.prompt, {
          sessionId,
          prompt: [{ type: "text", text }],
        })
        .then(
          (value) => settle(Effect.succeed(value)),
          () => settle(Effect.fail(new HarnessFailed({ operation: "prompt" }))),
        );
      return Stream.fromQueue(inbox).pipe(
        Stream.runForEach((item) =>
          Effect.map("update" in item ? calls.observe(item.update) : Effect.void, () =>
            publish(item),
          ),
        ),
      );
    }).pipe(
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          void takeCancel(turn);
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          receive = undefined;
        }),
      ),
      Effect.ensuring(calls.finish),
    );
    const reply = yield* Deferred.await(result).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Reply)),
      Effect.mapError(() => new HarnessFailed({ operation: "prompt" })),
    );
    const end = ended(turn, reply);
    const { tokens } = end.usage;
    yield* Effect.annotateCurrentSpan("gen_ai.response.finish_reasons", [end.reason]);
    if (tokens) {
      yield* Effect.annotateCurrentSpan({
        "gen_ai.usage.input_tokens": tokens.input,
        "gen_ai.usage.output_tokens": tokens.output,
      });
      if (tokens.cached !== null)
        yield* Effect.annotateCurrentSpan("gen_ai.usage.cache_read.input_tokens", tokens.cached);
    }
    publish(end);
  });

  const send = (text: string, fold: (item: Update | Ended) => void) =>
    Stream.callback<Update | Ended, HarnessFailed | NoSession>((output) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => pending);
        if (closed) return yield* new NoSession();
        yield* run(text, (item) => {
          fold(item);
          Queue.offerUnsafe(output, item);
        });
        yield* Queue.end(output);
      }).pipe(gate.withPermit),
    );
  return { send, answer, cancel };
});
