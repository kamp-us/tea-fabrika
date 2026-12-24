import {
  agent,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  RequestError,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionConfigOption,
  type SessionUpdate,
} from "@agentclientprotocol/sdk";
import { Effect, Equal } from "effect";
import { SecureRandom } from "effect/crypto";

import type { Harness, StopReason, Tokens } from "./values.ts";

/** A fresh script per open. Running out of replies fails the request. */
export const row = (
  script: ReadonlyArray<{
    readonly history?: ReadonlyArray<string>;
    readonly reason: StopReason;
    readonly tokens: Tokens | null;
    readonly request?: Omit<RequestPermissionRequest, "sessionId">;
    readonly updates?: ReadonlyArray<SessionUpdate>;
  }>,
  options?: { readonly offers?: ReadonlyArray<SessionConfigOption> },
): Harness & {
  readonly prompts: number;
  readonly outcomes: ReadonlyArray<RequestPermissionResponse["outcome"]>;
} => {
  const outcomes: RequestPermissionResponse["outcome"][] = [];
  const histories = new Map<string, { folder: string; texts: string[] }>();
  let prompts = 0;
  return {
    outcomes,
    get prompts() {
      return prompts;
    },
    start: () =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const requests = new TransformStream<Uint8Array>();
          const responses = new TransformStream<Uint8Array>();
          let configOptions = [...(options?.offers ?? [])];
          let cancelled = false;
          const peer = agent()
            .onRequest(methods.agent.initialize, () => ({
              protocolVersion: PROTOCOL_VERSION,
              agentCapabilities: { sessionCapabilities: { resume: {}, systemPrompt: {} } },
            }))
            .onRequest(methods.agent.session.new, ({ params }) => {
              const sessionId = SecureRandom.uuidV4Unsafe();
              histories.set(sessionId, { folder: params.cwd, texts: [] });
              return { sessionId, configOptions };
            })
            .onRequest(methods.agent.session.resume, ({ params }) => {
              if (histories.get(params.sessionId)?.folder !== params.cwd)
                throw RequestError.sessionNotFound(params.sessionId);
              return { configOptions };
            })
            .onRequest(methods.agent.session.setConfigOption, ({ params }) => {
              const { configId, value } = params;
              if (typeof value !== "string") throw new Error("Expected a selection");
              configOptions = configOptions.map((option) =>
                option.type === "select" && option.id === configId
                  ? { ...option, currentValue: value }
                  : option,
              );
              return { configOptions };
            })
            .onNotification(methods.agent.session.cancel, () => {
              cancelled = true;
            })
            .onRequest(methods.agent.session.prompt, async ({ client, params }) => {
              prompts++;
              cancelled = false;
              const history = histories.get(params.sessionId);
              if (!history) throw RequestError.sessionNotFound(params.sessionId);
              const next = script[history.texts.length];
              if (!next) throw new Error("Script exhausted");
              if (next.history && !Equal.equals(next.history, history.texts))
                throw new Error("Unexpected history");
              const [prompt] = params.prompt;
              if (prompt?.type !== "text") throw new Error("Expected text");
              history.texts.push(prompt.text);
              const { reason, tokens, updates = [], request } = next;
              if (request) {
                const { outcome } = await client.request(methods.client.session.requestPermission, {
                  ...request,
                  sessionId: params.sessionId,
                });
                outcomes.push(outcome);
              }
              for (const [i, update] of updates.entries()) {
                // Let a reader act before the next scripted update.
                if (i > 0) await Effect.runPromise(Effect.yieldNow);
                if (cancelled) break;
                await client.notify(methods.client.session.update, {
                  sessionId: params.sessionId,
                  update,
                });
              }
              return {
                stopReason: cancelled ? "cancelled" : reason,
                usage: tokens && {
                  inputTokens: tokens.input,
                  outputTokens: tokens.output,
                  totalTokens: tokens.input + tokens.output,
                  cachedReadTokens: tokens.cached,
                },
              };
            })
            .connect(ndJsonStream(responses.writable, requests.readable));
          return { peer, input: responses.readable, output: requests.writable };
        }),
        ({ peer }) => Effect.sync(() => peer.close()),
      ).pipe(Effect.map(({ input, output }) => ({ input, output }))),
  };
};
