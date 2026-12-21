import type {
  PermissionOption,
  RequestPermissionRequest,
  RequestPermissionResponse,
} from "@agentclientprotocol/sdk";
import { Clock, Duration, Effect } from "effect";
import { SecureRandom } from "effect/crypto";

import { PermissionAnswered, Permissions, RequestId, type TurnId, type Update } from "../values.ts";

export const cancelled: RequestPermissionResponse = { outcome: { outcome: "cancelled" } };

type Choice = "allow" | "reject";
type Decision =
  | [reason: "rule" | "reply", choice: Choice]
  | [reason: "timeout" | "withdrawn" | "cancel" | "close" | "ended"];
const answerer = {
  rule: "session",
  reply: "sender",
  timeout: "session",
  cancel: "session",
  withdrawn: "harness",
  ended: "harness",
  close: "session",
} as const;

// The harness receives only an id. An ambiguous id could select a persistent grant.
const choices = (options: ReadonlyArray<PermissionOption>, cancels: ReadonlyArray<string>) => {
  const seen = new Set<string>();
  const skip = new Set(cancels);
  for (const { optionId } of options) {
    if (seen.has(optionId)) skip.add(optionId);
    seen.add(optionId);
  }
  const first = (reply: Choice) =>
    options.find(({ optionId, kind }) => kind === `${reply}_once` && !skip.has(optionId))?.optionId;
  return { allow: first("allow"), reject: first("reject") };
};

export const make = Effect.fnUntraced(function* (
  turn: TurnId,
  rule: Permissions,
  cancels: ReadonlyArray<string> = [],
  publish: (item: Update) => void,
) {
  const clock = yield* Clock.Clock;
  const run = Effect.runCallbackWith(yield* Effect.context());
  const waiting = new Map<RequestId, (...decision: Decision) => boolean>();

  const receive = ({ toolCall, options }: RequestPermissionRequest, signal: AbortSignal) => {
    const start = clock.monotonicTimeNanosUnsafe();
    const request = RequestId.make(SecureRandom.uuidV4Unsafe());
    const { toolCallId } = toolCall;
    const ids = choices(options, cancels);
    const record = ([reason, choice]: Decision): RequestPermissionResponse => {
      const reply = reason === "timeout" ? "reject" : choice;
      const optionId = reply && ids[reply];
      publish(
        PermissionAnswered.make({
          turn,
          request,
          toolCallId,
          answerer: answerer[reason],
          reason,
          reply: reply && optionId !== undefined ? reply : "cancelled",
          optionId: optionId ?? null,
        }),
      );
      return optionId === undefined ? cancelled : { outcome: { outcome: "selected", optionId } };
    };
    if (!Permissions.guards.ask(rule)) return record(["rule", rule._tag]);
    const { within } = rule;
    const ask = () => publish({ _tag: "permission_request", turn, request, toolCall, options });
    if (!Duration.isFinite(within) || !Duration.isPositive(within)) {
      ask();
      return record(["timeout"]);
    }
    const deadline = start + Duration.toNanosUnsafe(within);
    return new Promise<RequestPermissionResponse>((resolve) => {
      let stop: (() => void) | undefined;
      const withdraw = () => settle("withdrawn");
      // The SDK, the clock and a sender can all race to claim this request.
      const settle = (...decision: Decision) => {
        if (!waiting.delete(request)) return false;
        const [reason] = decision;
        const expired = reason === "reply" && clock.monotonicTimeNanosUnsafe() >= deadline;
        signal.removeEventListener("abort", withdraw);
        if (reason !== "timeout") stop?.();
        resolve(expired ? record(["timeout"]) : record(decision));
        return !expired;
      };
      waiting.set(request, settle);
      signal.addEventListener("abort", withdraw, { once: true });
      ask();
      if (signal.aborted) withdraw();
      if (!waiting.has(request)) return;
      stop = run(
        Effect.gen(function* () {
          // Host timers round to milliseconds. Only the captured clock decides expiry.
          while (true) {
            const remaining = deadline - clock.monotonicTimeNanosUnsafe();
            if (remaining <= 0n) return settle("timeout");
            yield* Effect.sleep(Duration.nanos(remaining));
          }
        }),
      );
    });
  };

  const answer = (request: RequestId, reply: Choice) =>
    waiting.get(request)?.("reply", reply) ?? false;
  const finish = (reason: "cancel" | "close" | "ended") => {
    for (const settle of waiting.values()) settle(reason);
  };
  return { receive, answer, finish };
});
