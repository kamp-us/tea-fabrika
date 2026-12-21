import { client, methods, ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk";
import { Effect, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import {
  Ended,
  type Harness,
  HarnessFailed,
  type Open,
  type SessionId,
  StopReason,
  TurnId,
} from "../values.ts";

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

export const connect = Effect.fnUntraced(function* (row: Harness, value: Open, id: SessionId) {
  const { input, output } = yield* row.start(value.folder);
  const { agent } = yield* Effect.acquireRelease(
    Effect.try({
      try: () => client().connect(ndJsonStream(output, input)),
      catch: () => new HarnessFailed({ operation: "start" }),
    }),
    (connection) => Effect.sync(() => connection.close()),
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

  return Effect.fn("agents.turn")(function* (text: string) {
    const turn = TurnId.make(SecureRandom.uuidV4Unsafe());
    yield* Effect.annotateCurrentSpan({
      "gen_ai.operation.name": "invoke_agent",
      "gen_ai.conversation.id": id,
      "kalfa.agents.turn.id": turn,
    });
    const reply = yield* request("prompt", Reply, () =>
      agent.request(methods.agent.session.prompt, {
        sessionId,
        prompt: [{ type: "text", text }],
      }),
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
    return end;
  });
});
