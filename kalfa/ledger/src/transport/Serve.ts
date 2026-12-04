/**
 * The app's half of the remote ledger over a connection: it answers every call a connection sends, against the log the connection named when it opened.
 */
import { Format, Transport, type Traced } from "@kalfa/transport";
import { Clock, Context, Effect, Exit, FiberMap, Layer, Option, Queue, Result, Schema, Stream } from "effect";
import type { Socket } from "effect/socket";
import { RemoteLedger } from "../Ledger.ts";
import { answer } from "./internal/answer.ts";
import { Answer, type Call, Refd, Sent, type Log } from "./internal/wire.ts";

/**
 * The two logs the app's half serves, each as a RemoteLedger: the app's own log and the span log (decision 0079).
 *
 * @category services
 */
export class Logs extends Context.Service<Logs, { readonly [L in Log]: RemoteLedger["Service"] }>()(
  "@kalfa/ledger/transport/Logs",
) {
  /**
   * Builds each log's layer once, in this layer's own scope, and keeps its RemoteLedger, so every connection served from it reaches the same two ledgers. A
   * layer that gives the Ledger gives the RemoteLedger too, with its admissions and stamps, so a far append passes them as any append does.
   */
  static readonly layer = <E1, R1, E2, R2>(logs: {
    readonly app: Layer.Layer<RemoteLedger, E1, R1>;
    readonly spans: Layer.Layer<RemoteLedger, E2, R2>;
  }): Layer.Layer<Logs, E1 | E2, R1 | R2> =>
    Layer.effect(
      Logs,
      Effect.gen(function* () {
        const app = Context.get(yield* Layer.build(logs.app), RemoteLedger);
        const spans = Context.get(yield* Layer.build(logs.spans), RemoteLedger);

        return Logs.of({ app, spans });
      }),
    );
}

/** The answer a value with a `ref` that is no call gets: one defect naming the call, of the kind of answer its tag asks for. */
const misshapen = (ref: number, tag: string | undefined): Answer => {
  const died = Exit.die(
    new Error(`${tag === undefined ? "call" : tag.toLowerCase()}: the call is not the wire's shape`),
  );

  return tag === "Append"
    ? { _tag: "Appended", ref, exit: died }
    : tag === "Wait"
      ? { _tag: "Waited", ref, exit: died }
      : { _tag: "Ended", ref, exit: died };
};

/**
 * Records what the app's half turned away as the event `name`, with nothing of the value itself, on a short `ledger.serve` span of its own: no span is
 * current where a frame is read, since Transport's `transport.socket` span covers only its own work.
 */
const event = (name: string): Effect.Effect<void> =>
  Effect.flatMap(Effect.currentSpan, (span) =>
    Effect.flatMap(Clock.currentTimeNanos, (now) =>
      Effect.sync(() => {
        span.event(name, now);
      }),
    ),
  ).pipe(Effect.withSpan("ledger.serve"), Effect.ignore);

/** What one call runs under: the far caller's trace when the frame carried one, and on the span log no tracer at all (decision 0079). */
const under =
  (log: Log, trace: Traced<unknown>["trace"]) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    log === "spans"
      ? Effect.withTracerEnabled(effect, false)
      : Option.match(trace, { onNone: () => effect, onSome: (parent) => Effect.withParentSpan(effect, parent) });

/**
 * The app's half: answers every call on the connection the gateway hands it (the `Socket`), against the log its opening named, until the connection ends. A
 * first value that is no `Open` ends the connection, since it names no log, with a `ledger.serve.refused` span event. Calls run at the same time, so a wait never holds up an append, and their answers
 * go back as they come. `Interrupt` stops a call; a value with a `ref` that is no call gets one defect answer for that `ref`; anything else is dropped, with a `ledger.serve.dropped` span event (none on the span log). On the
 * span log no call makes a span. It never fails: closing the connection, from either end, ends it and interrupts every call still running.
 *
 * @category serving
 */
export const serve: Effect.Effect<void, never, Socket.Socket | Format | Logs> = Effect.scoped(
  Effect.gen(function* () {
    const logs = yield* Logs;
    const format = yield* Format;
    const readSent = Schema.decodeUnknownResult(format.codecFor(Sent));
    const readRefd = Schema.decodeUnknownResult(format.codecFor(Refd));
    const answers = yield* Queue.unbounded<Answer>();
    const calls = yield* FiberMap.make<number>();
    const offer = (each: Answer) => Queue.offer(answers, each);

    /** The log this connection named: none until its `Open`. */
    let opened = Option.none<Log>();

    const run = (log: Log, call: Call, trace: Traced<unknown>["trace"]) =>
      FiberMap.run(calls, call.ref, Stream.runForEach(answer(logs[log], call), offer).pipe(under(log, trace)));

    /** One frame's value: `false` ends the connection. */
    const step = ({ value, trace }: Traced<Schema.Json>): Effect.Effect<boolean> => {
      const sent = readSent(value);

      if (Option.isNone(opened)) {
        if (Result.isSuccess(sent) && sent.success._tag === "Open") {
          opened = Option.some(sent.success.log);

          return Effect.succeed(true);
        }

        return Effect.as(event("ledger.serve.refused"), false);
      }

      const log = opened.value;

      if (Result.isFailure(sent)) {
        const refd = readRefd(value);

        return Result.isSuccess(refd)
          ? Effect.as(offer(misshapen(refd.success.ref, refd.success._tag)), true)
          : Effect.as(under(log, Option.none())(event("ledger.serve.dropped")), true);
      }

      switch (sent.success._tag) {
        case "Open":
          return Effect.succeed(true);
        case "Interrupt":
          return Effect.as(FiberMap.remove(calls, sent.success.ref), true);
        default:
          return Effect.as(run(log, sent.success, trace), true);
      }
    };

    yield* Stream.fromQueue(answers).pipe(
      Transport.encode(Answer),
      Transport.socket,
      Transport.decodeTraced(Schema.Json),
      Stream.runForEachWhile(step),
      Effect.ignore,
    );
  }),
);
