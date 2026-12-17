/**
 * The app's half of the remote ledger over a connection: it answers every call a connection sends, against the log the connection named when it opened.
 */
import { Format, Transport, type Traced } from "@kalfa/transport";
import { Context, Effect, FiberMap, Layer, Option, Queue, Schema, Stream } from "effect";
import type { Socket } from "effect/socket";

import { RemoteLedger } from "../Ledger.ts";
import { answer } from "./internal/answer.ts";
import { decide, event } from "./internal/step.ts";
import { Answer, type Call, Refd, Sent, type Log } from "./internal/wire.ts";

/** Node's app's half serves both logs. */
const SERVED: ReadonlySet<Log> = new Set(["app", "spans"]);

/**
 * The two logs the app's half serves, each as a RemoteLedger: the app's own log and the span log (decision 1882).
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

/** What one call runs under: the far caller's trace when the frame carried one, and on the span log no tracer at all (decision 1882). */
const under =
  (log: Log, trace: Traced<unknown>["trace"]) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    log === "spans"
      ? Effect.withTracerEnabled(effect, false)
      : Option.match(trace, {
          onNone: () => effect,
          onSome: (parent) => Effect.withParentSpan(effect, parent),
        });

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
    const read = {
      sent: Schema.decodeUnknownResult(format.codecFor(Sent)),
      refd: Schema.decodeUnknownResult(format.codecFor(Refd)),
    };
    const answers = yield* Queue.unbounded<Answer>();
    const calls = yield* FiberMap.make<number>();
    const offer = (each: Answer) => Queue.offer(answers, each);

    /** The log this connection named: none until its `Open`. */
    let opened = Option.none<Log>();

    const run = (log: Log, call: Call, trace: Traced<unknown>["trace"]) =>
      FiberMap.run(
        calls,
        call.ref,
        Stream.runForEach(answer(logs[log], call), offer).pipe(under(log, trace)),
      );

    /** One frame's value, as the shared step says: `false` ends the connection. */
    const step = ({ value, trace }: Traced<Schema.Json>): Effect.Effect<boolean> => {
      const decided = decide(SERVED, opened, value, read);

      switch (decided._tag) {
        case "Open":
          return Effect.sync(() => {
            opened = Option.some(decided.log);

            return true;
          });
        case "End":
          return Effect.as(event("ledger.serve.refused"), false);
        case "Run":
          return Effect.as(run(decided.log, decided.call, trace), true);
        case "Stop":
          return Effect.as(FiberMap.remove(calls, decided.ref), true);
        case "Answer":
          return Effect.as(offer(decided.answer), true);
        case "Drop":
          // The span log keeps no record of its own connection (decision 1882).
          return Effect.as(
            Option.contains(opened, "spans") ? Effect.void : event("ledger.serve.dropped"),
            true,
          );
        case "Nothing":
          return Effect.succeed(true);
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
