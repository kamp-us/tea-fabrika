/**
 * What one frame's value does to a connection of the remote ledger, as one pure step: the rules the app's half keeps on every host. Node's `serve` performs
 * the step over a socket, and the Ledger object's class performs it in its gateway's frame handler, so the two cannot drift.
 */
import { Clock, Effect, Exit, Option, Result, type Schema } from "effect";

import type { Answer, Call, Log, Refd, Sent } from "./wire.ts";

/**
 * What one frame's value does: `Open` saves the log and sends nothing; `End` ends the connection with a `ledger.serve.refused` event; `Run` runs a call on
 * the opened log; `Stop` stops the call of a `ref`; `Answer` sends the one defect answer a value with a `ref` that is no call gets; `Drop` drops the value
 * with a `ledger.serve.dropped` event; `Nothing` changes nothing (a second `Open`).
 */
export type Step =
  | { readonly _tag: "Open"; readonly log: Log }
  | { readonly _tag: "End" }
  | { readonly _tag: "Run"; readonly log: Log; readonly call: Call }
  | { readonly _tag: "Stop"; readonly ref: number }
  | { readonly _tag: "Answer"; readonly answer: Answer }
  | { readonly _tag: "Drop" }
  | { readonly _tag: "Nothing" };

/** How a host reads a value: as what the command's half sends, and as a value that names a `ref`. */
export interface Readers {
  readonly sent: (value: unknown) => Result.Result<Sent, unknown>;
  readonly refd: (value: unknown) => Result.Result<typeof Refd.Type, unknown>;
}

/** The answer a value with a `ref` that is no call gets: one defect naming the call, of the kind of answer its tag asks for. */
const misshapen = (ref: number, tag: string | undefined): Answer => {
  const died = Exit.die(
    new Error(
      `${tag === undefined ? "call" : tag.toLowerCase()}: the call is not the wire's shape`,
    ),
  );

  return tag === "Append"
    ? { _tag: "Appended", ref, exit: died }
    : tag === "Wait"
      ? { _tag: "Waited", ref, exit: died }
      : { _tag: "Ended", ref, exit: died };
};

/**
 * The step for one value. `served` is the logs this host serves, and `opened` the log the connection named, if it has. Before an `Open`, only an `Open` for a
 * served log is taken; anything else ends the connection, since it names no log this host serves. After it, a call runs, `Interrupt` stops one, a second
 * `Open` changes nothing, a value with a `ref` that is no call gets one defect answer, and anything else is dropped.
 */
export const decide = (
  served: ReadonlySet<Log>,
  opened: Option.Option<Log>,
  value: Schema.Json,
  read: Readers,
): Step => {
  const sent = read.sent(value);

  if (Option.isNone(opened)) {
    return Result.isSuccess(sent) && sent.success._tag === "Open" && served.has(sent.success.log)
      ? { _tag: "Open", log: sent.success.log }
      : { _tag: "End" };
  }

  if (Result.isFailure(sent)) {
    const refd = read.refd(value);

    return Result.isSuccess(refd)
      ? { _tag: "Answer", answer: misshapen(refd.success.ref, refd.success._tag) }
      : { _tag: "Drop" };
  }

  switch (sent.success._tag) {
    case "Open":
      return { _tag: "Nothing" };
    case "Interrupt":
      return { _tag: "Stop", ref: sent.success.ref };
    default:
      return { _tag: "Run", log: opened.value, call: sent.success };
  }
};

/**
 * Records what the app's half turned away as the event `name`, with nothing of the value itself, on a short `ledger.serve` span of its own, a child of
 * whatever span is current where the host reads the frame.
 */
export const event = (name: "ledger.serve.refused" | "ledger.serve.dropped"): Effect.Effect<void> =>
  Effect.flatMap(Effect.currentSpan, (span) =>
    Effect.flatMap(Clock.currentTimeNanos, (now) =>
      Effect.sync(() => {
        span.event(name, now);
      }),
    ),
  ).pipe(Effect.withSpan("ledger.serve"), Effect.ignore);
