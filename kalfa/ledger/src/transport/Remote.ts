/**
 * The command's half of the remote ledger over a connection: the RemoteLedger over a socket the app's gateway has already signed in.
 */
import { Format, Transport, type Traced } from "@kalfa/transport";
import type { Scope } from "effect";
import {
  Cause,
  Deferred,
  type Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  PubSub,
  Queue,
  Redacted,
  References,
  Result,
  Schema,
  Stream,
  Tracer,
} from "effect";
import type { Socket } from "effect/socket";

import type { Entry } from "../Entry.ts";
import type { EmptyTypes } from "../Errors.ts";
import { BadRow, type Failure, Unreachable } from "../Errors.ts";
import * as Remote from "../internal/remote.ts";
import * as Spans from "../internal/spans.ts";
import { RemoteLedger } from "../Ledger.ts";
import { Answer, type Call, Refd, Sent, type Log } from "./internal/wire.ts";

/** The RPC system a span names: kalfa's own calls over Transport's frames, which no listed value of the OpenTelemetry convention names. */
const SYSTEM = "kalfa_transport";

type Appended = Extract<Answer, { readonly _tag: "Appended" }>;
type Waited = Extract<Answer, { readonly _tag: "Waited" }>;
type Line = Extract<Answer, { readonly _tag: "Line" }>;
type Name = Extract<Answer, { readonly _tag: "Name" }>;
type Ended = Extract<Answer, { readonly _tag: "Ended" }>;

/** An answer to one call: every answer but a `Wake`, which names no call. */
type CallAnswer = Exclude<Answer, { readonly _tag: "Wake" }>;

/**
 * A call waiting for its answers. `deliver` takes one answer for its `ref`: `more` when the call waits for more, `last` when the call has all it waits for,
 * and `misfit` for an answer no call of its kind gets. `fail` ends the call with a failure.
 */
interface Pending {
  readonly deliver: (answer: CallAnswer) => "more" | "last" | "misfit";
  readonly fail: (failure: Failure) => void;
}

/**
 * An `Ended` for a follow, which ends only when it fails: a failure of the follow's own (a `Failure`) or a defect ends it with that, and is its last answer;
 * anything else, an `Ended` with success or `EmptyTypes` included, is no answer a follow gets.
 */
const endFollow = (inbox: Queue.Queue<Entry, Failure>, answer: Ended): "last" | "misfit" => {
  const exit = answer.exit;

  if (Exit.isSuccess(exit)) {
    return "misfit";
  }

  const [reason, ...more] = exit.cause.reasons;

  if (reason === undefined || more.length > 0) {
    return "misfit";
  }

  if (Cause.isDieReason(reason)) {
    Queue.failCauseUnsafe(inbox, Cause.die(reason.defect));

    return "last";
  }

  if (Cause.isFailReason(reason) && !Predicate.isTagged(reason.error, "EmptyTypes")) {
    Queue.failCauseUnsafe(inbox, Cause.fail(reason.error));

    return "last";
  }

  return "misfit";
};

/** A failure that holds what went wrong as its hidden cause. */
const unreachable = (cause: unknown) => new Unreachable({ cause: Redacted.make(cause) });

const badRow = (cause: unknown) => new BadRow({ cause: Redacted.make(cause) });

/** The span options of one call. */
const spanOf = (call: string) => ({
  kind: "client" as const,
  attributes: { "rpc.system.name": SYSTEM, "rpc.method": `Ledger/${call}` },
});

/**
 * The trace a call's frame carries: the current span's, unless `DisablePropagation` is on for the fiber, or there is no span. A span that carries
 * `DisablePropagation` itself is a noop span, whose ids are no W3C ones, and Transport writes no trace for those.
 */
const currentTrace: Effect.Effect<Option.Option<Tracer.ExternalSpan>> = Effect.gen(function* () {
  if (yield* Tracer.DisablePropagation) {
    return Option.none();
  }

  return Option.map(yield* Effect.option(Effect.currentSpan), (span) =>
    Tracer.externalSpan({ traceId: span.traceId, spanId: span.spanId, sampled: span.sampled }),
  );
});

/**
 * The command's half: the RemoteLedger over a socket the app's gateway has already signed in, which names `log` in its first frame. Building it sends that
 * frame, and fails `Unreachable` when it cannot. Each call runs the Ledger's own checks before it sends, so a refusal of those sends nothing, and decodes
 * every answer: one that does not decode fails `BadRow`. Calls run at the same time on the connection. Once the connection is gone, from either end, every call
 * waiting fails `Unreachable`, and so does every later call, at once. Interrupting a call, or stopping a read early, tells the app to stop it.
 *
 * Each call ends one span of kind `client`, `ledger.<call>`, with `rpc.system.name` `kalfa_transport`, `rpc.method` `Ledger/<call>`, and `error.type` the
 * error's tag (`_OTHER` for a defect) when it failed. A read's and a list's span lasts their stream's life, and a wait's covers every time it asked. Its
 * trace rides the call's frame, so the app's spans join it. No stream, id, type, body or metadata goes on it. On the span log (decision 1882) it makes no
 * span at all and sends no trace.
 *
 * A wait the far end parked asks again, with the same `ref`, at each `Wake` of its stream, and after `recheck` (`RECHECK` when left out) with none: a wake
 * is a hint, so a lost one costs one recheck, never a hung wait. A `Wake` for a stream no wait holds is dropped.
 *
 * @category layers
 */
export const layer = (
  log: Log,
  options?: { readonly recheck?: Duration.Input },
): Layer.Layer<RemoteLedger, Unreachable, Socket.Socket | Format> =>
  Layer.effect(
    RemoteLedger,
    Effect.gen(function* () {
      const format = yield* Format;
      const readAnswer = Schema.decodeUnknownResult(format.codecFor(Answer));
      const readRefd = Schema.decodeUnknownResult(format.codecFor(Refd));
      const outbox = yield* Queue.unbounded<Traced<Sent>>();
      const pending = new Map<number, Pending>();
      const opened = yield* Deferred.make<void>();
      const ended = yield* Deferred.make<void>();
      /** The stream of each `Wake`, for the waits that hold one. */
      const wakes = yield* PubSub.unbounded<string>();
      const recheck = options?.recheck ?? Remote.RECHECK;
      let next = 0;
      /** Set once the connection is gone: every later call fails at once. */
      let gone = false;

      /** The connection is gone: every call waiting fails with `failure`. */
      const end = (failure: Failure) =>
        Effect.andThen(
          Effect.sync(() => {
            gone = true;
            const waiting = [...pending.values()];
            pending.clear();
            waiting.forEach((call) => call.fail(failure));
          }),
          Deferred.succeed(ended, undefined),
        );

      /** One answer to its call, or a wake to the waits on its stream. An answer for a `ref` nobody waits on is late, for a call already stopped, and is dropped. */
      const route = (answer: Answer) =>
        answer._tag === "Wake"
          ? Effect.asVoid(PubSub.publish(wakes, answer.stream))
          : Effect.sync(() => {
              const call = pending.get(answer.ref);

              if (call === undefined) {
                return;
              }

              // Out of `pending` before the call hears its answer: hearing it can end the call's scope at once, and the release must then find the call
              // answered, or it tells the app to stop a call that is already done.
              pending.delete(answer.ref);

              const taken = call.deliver(answer);

              if (taken === "more") {
                pending.set(answer.ref, call);

                return;
              }

              if (taken === "misfit") {
                call.fail(badRow(answer));
              }
            });

      /** One frame's value: an answer, a value tied to a call by its `ref` that is no answer (that call fails `BadRow`), or neither, which ends it all. */
      const received = (value: Schema.Json): Effect.Effect<void, BadRow> => {
        const read = readAnswer(value);

        if (Result.isSuccess(read)) {
          return route(read.success);
        }

        const refd = readRefd(value);

        if (Result.isFailure(refd)) {
          return Effect.fail(badRow(read.failure));
        }

        return Effect.sync(() => {
          const call = pending.get(refd.success.ref);

          if (call !== undefined) {
            pending.delete(refd.success.ref);
            call.fail(badRow(read.failure));
          }
        });
      };

      const send = (value: Sent, trace: Option.Option<Tracer.ExternalSpan>) =>
        Queue.offer(outbox, { value, trace });

      // The opening first; once the socket asks for the frame after it, the opening is written.
      const frames = Stream.concat(
        Transport.encodeTraced(Sent)(
          Stream.succeed({ value: { _tag: "Open" as const, log }, trace: Option.none() }),
        ),
        Stream.concat(
          Stream.fromEffect(Deferred.succeed(opened, undefined)).pipe(Stream.drain),
          Transport.encodeTraced(Sent)(Stream.fromQueue(outbox)),
        ),
      );

      const pipeline = frames.pipe(
        Transport.socket,
        Transport.decode(Schema.Json),
        Stream.runForEach(received),
        Effect.onExit((exit) =>
          end(
            Exit.isFailure(exit) &&
              Option.exists(
                Cause.findErrorOption(exit.cause),
                (error) => !Predicate.isTagged(error, "SocketError"),
              )
              ? badRow(Cause.squash(exit.cause))
              : unreachable(
                  Exit.isFailure(exit) ? Cause.squash(exit.cause) : "the connection closed",
                ),
          ),
        ),
      );

      const quiet = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        log === "spans" ? Effect.withTracerEnabled(effect, false) : effect;

      yield* Effect.forkScoped(quiet(Effect.ignore(pipeline)));

      // Built once the opening is written; a connection gone before that fails the build.
      yield* Effect.raceFirst(
        Deferred.await(opened),
        Effect.andThen(
          Deferred.await(ended),
          Effect.fail(unreachable("the connection closed before it opened")),
        ),
      );

      /**
       * Sends the call of a new `ref` and waits for its answers in `pending`, for the scope: a call made once the connection is gone fails `Unreachable`
       * at once and sends nothing. When the scope closes on a call still waiting (an interrupt, or a read stopped early), the app is told to stop it.
       */
      const ask = (
        call: (ref: number) => Call,
        waiting: Pending,
      ): Effect.Effect<number, Unreachable, Scope.Scope> =>
        Effect.flatMap(currentTrace, (trace) =>
          Effect.acquireRelease(
            Effect.suspend(() => {
              if (gone) {
                return Effect.fail(unreachable("the connection is gone"));
              }

              const ref = next++;
              pending.set(ref, waiting);

              return Effect.as(send(call(ref), trace), ref);
            }),
            (ref) =>
              Effect.suspend(() => {
                if (pending.get(ref) !== waiting) {
                  return Effect.void;
                }

                pending.delete(ref);

                return send({ _tag: "Interrupt", ref }, Option.none());
              }),
          ),
        );

      /** A call answered once, with one answer of `tag`, its exit found possible. */
      const once = <A extends Appended | Waited>(tag: A["_tag"], call: (ref: number) => Call) =>
        Effect.scoped(
          Effect.gen(function* () {
            const answered = yield* Deferred.make<A, Failure>();
            const isIt = (answer: CallAnswer): answer is A => answer._tag === tag;

            yield* ask(call, {
              deliver: (answer) =>
                isIt(answer) && Deferred.doneUnsafe(answered, Effect.succeed(answer))
                  ? "last"
                  : "misfit",
              fail: (failure) => Deferred.doneUnsafe(answered, Effect.fail(failure)),
            });

            return yield* Deferred.await(answered);
          }),
        );

      /**
       * A wait, answered once: it asks, then, until the answer comes, asks again under the same `ref` at each wake of its stream and at each recheck. The
       * wakes are listened for before the first ask, so a wake that comes before the far end's answer is not lost.
       */
      const waited = (stream: string, after: number) =>
        Effect.scoped(
          Effect.gen(function* () {
            const answered = yield* Deferred.make<Waited, Failure>();
            const subscription = yield* PubSub.subscribe(wakes);
            const woken = Effect.gen(function* () {
              for (;;) {
                if ((yield* PubSub.take(subscription)) === stream) {
                  return;
                }
              }
            });
            const call = (ref: number): Call => ({ _tag: "Wait", ref, stream, after });
            const waiting: Pending = {
              deliver: (answer) =>
                answer._tag === "Waited" && Deferred.doneUnsafe(answered, Effect.succeed(answer))
                  ? "last"
                  : "misfit",
              fail: (failure) => Deferred.doneUnsafe(answered, Effect.fail(failure)),
            };
            const ref = yield* ask(call, waiting);
            const trace = yield* currentTrace;

            for (;;) {
              const answer = yield* Effect.raceFirst(
                Effect.asSome(Deferred.await(answered)),
                Effect.as(Effect.timeoutOption(woken, recheck), Option.none<Waited>()),
              );

              if (Option.isSome(answer)) {
                return answer.value;
              }

              // Asked again only while the call still waits on this `ref`: once the connection is gone, the answer is the failure it left.
              if (!gone && pending.get(ref) === waiting) {
                yield* send(call(ref), trace);
              }
            }
          }),
        );

      /** A call answered by lines of `tag`, then `Ended`. */
      const lines = <A extends Line | Name>(tag: A["_tag"], call: (ref: number) => Call) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const inbox = yield* Queue.unbounded<A | Ended, Failure>();
            const isLine = (answer: CallAnswer): answer is A => answer._tag === tag;

            yield* ask(call, {
              deliver: (answer) =>
                isLine(answer)
                  ? (Queue.offerUnsafe(inbox, answer), "more")
                  : answer._tag === "Ended"
                    ? (Queue.offerUnsafe(inbox, answer), "last")
                    : "misfit",
              fail: (failure) => Queue.failCauseUnsafe(inbox, Cause.fail(failure)),
            });

            return Stream.fromQueue(inbox).pipe(
              Stream.takeUntil((answer) => answer._tag === "Ended"),
            );
          }),
        );

      /**
       * A follow: its `Line`s, each given once and in order, for the scope. A line at or below the last revision given is dropped; one past the next asks
       * again, under the same `ref`, from the last revision given, once for each such revision, and is dropped: the far end answers at least once, and the
       * follow gives each entry exactly once. A follow is answered by nothing else: an `Ended` is its failure or defect, and any other answer, an `Ended`
       * with success, `EmptyTypes` or a line of another stream fails it `BadRow`. Nothing is asked while it is idle: the far end holds the follow.
       */
      const followed = (stream: string, after: number) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const inbox = yield* Queue.unbounded<Entry, Failure>();
            const trace = yield* currentTrace;
            const call = (ref: number, from: number): Call => ({
              _tag: "Follow",
              ref,
              stream,
              after: from,
            });
            /** The follow's `ref`, once `ask` made it: every re-ask goes under it. */
            let ref = 0;
            /** The revision of the last entry given. */
            let last = after;
            /** The last revision a gap was asked again from, so a gap is asked once while its answer is on the way. */
            let asked = Option.none<number>();

            yield* traced("follow")(
              ask(
                (made) => {
                  ref = made;

                  return call(made, after);
                },
                {
                  deliver: (answer) => {
                    if (answer._tag === "Ended") {
                      return endFollow(inbox, answer);
                    }

                    if (answer._tag !== "Line" || answer.entry.stream !== stream) {
                      return "misfit";
                    }

                    const revision = answer.entry.revision;

                    if (revision === last + 1) {
                      last = revision;
                      Queue.offerUnsafe(inbox, answer.entry);
                    } else if (revision > last + 1 && !Option.contains(asked, last)) {
                      asked = Option.some(last);
                      Queue.offerUnsafe(outbox, { value: call(ref, last), trace });
                    }

                    return "more";
                  },
                  fail: (failure) => Queue.failCauseUnsafe(inbox, Cause.fail(failure)),
                },
              ),
            );

            return Stream.fromQueue(inbox);
          }),
        );

      /** An `Ended` as the end of a stream: nothing more, or its failure or defect, once found possible. */
      const endOf = (answer: Ended) =>
        Stream.unwrap(
          Effect.map(Remote.possible(answer.exit, answer), (exit) =>
            Exit.isSuccess(exit) ? Stream.empty : Stream.failCause(exit.cause),
          ),
        );

      const traced =
        (call: string) =>
        <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          quiet(
            effect.pipe(
              Effect.tapCause(Spans.markFailed),
              Effect.withSpan(`ledger.${call}`, spanOf(call)),
            ),
          );

      const tracedStream =
        (call: string) =>
        <A, E, R>(stream: Stream.Stream<A, E, R>) =>
          stream.pipe(
            Stream.tapCause(Spans.markFailed),
            Stream.withSpan(`ledger.${call}`, spanOf(call)),
          );

      const quietStream = <A, E, R>(stream: Stream.Stream<A, E, R>) =>
        log === "spans" ? Stream.provideService(stream, References.TracerEnabled, false) : stream;

      const calls = {
        append: (stream, id, entry, options) =>
          traced("append")(
            Remote.append(stream, id, entry, options, (sent) =>
              Effect.flatMap(
                once<Appended>("Appended", (ref) => ({
                  _tag: "Append",
                  ref,
                  stream: sent.stream,
                  id: sent.id,
                  entry: sent.entry,
                  ...Option.match(sent.expected, {
                    onNone: () => ({}),
                    onSome: (expectedRevision) => ({ expectedRevision }),
                  }),
                })),
                (answer) => Effect.flatten(Remote.possible(answer.exit, answer)),
              ),
            ),
          ),
        read: (stream, after, options) =>
          quietStream(
            tracedStream("read")(
              Remote.read(stream, after, options, (name, from, types) =>
                lines<Line>("Line", (ref) => ({
                  _tag: "Read",
                  ref,
                  stream: name,
                  after: from,
                  ...(types === undefined ? {} : { types: [...types] }),
                })).pipe(
                  Stream.flatMap((answer): Stream.Stream<Entry, EmptyTypes | Failure> => {
                    if (answer._tag === "Ended") {
                      return endOf(answer);
                    }

                    return answer.entry.stream === name
                      ? Stream.succeed(answer.entry)
                      : Stream.fail(badRow(answer));
                  }),
                ),
              ),
            ),
          ),
        wait: (stream, after) =>
          traced("wait")(
            Remote.wait(stream, after, (name, from) =>
              Effect.flatMap(waited(name, from), (answer) =>
                Effect.flatten(Remote.possible(answer.exit, answer)),
              ),
            ),
          ),
        streams: (prefix) =>
          quietStream(
            tracedStream("streams")(
              Remote.streams(prefix, (from) =>
                lines<Name>("Name", (ref) => ({ _tag: "Streams", ref, prefix: from })).pipe(
                  Stream.flatMap((answer): Stream.Stream<string, Failure> =>
                    answer._tag === "Name"
                      ? Stream.succeed(answer.name)
                      : Stream.catchTag(endOf(answer), "EmptyTypes", (error) =>
                          Stream.fail(badRow(error)),
                        ),
                  ),
                ),
              ),
            ),
          ),
      } satisfies Omit<RemoteLedger["Service"], "follow">;

      return RemoteLedger.of({
        ...calls,
        follow: (stream, after) => quietStream(Remote.follow(stream, after, followed)),
      });
    }),
  );
