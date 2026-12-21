import {
  agent,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  type SessionUpdate,
} from "@agentclientprotocol/sdk";
import { Effect } from "effect";

import type { Harness, StopReason, Tokens } from "./values.ts";

/** A fresh script per open. Running out of replies fails the request. */
export const row = (
  script: ReadonlyArray<{
    readonly reason: StopReason;
    readonly tokens: Tokens | null;
    readonly updates?: ReadonlyArray<SessionUpdate>;
  }>,
): Harness & { readonly prompts: number } => {
  let prompts = 0;
  return {
    get prompts() {
      return prompts;
    },
    start: () =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const requests = new TransformStream<Uint8Array>();
          const responses = new TransformStream<Uint8Array>();
          let index = 0;
          let cancelled = false;
          const peer = agent()
            .onRequest(methods.agent.initialize, () => ({ protocolVersion: PROTOCOL_VERSION }))
            .onRequest(methods.agent.session.new, () => ({ sessionId: "one" }))
            .onNotification(methods.agent.session.cancel, () => {
              cancelled = true;
            })
            .onRequest(methods.agent.session.prompt, async ({ client, params }) => {
              prompts++;
              cancelled = false;
              const next = script[index++];
              if (!next) throw new Error("Script exhausted");
              const { reason, tokens, updates = [] } = next;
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
