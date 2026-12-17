/**
 * The stub: the RemoteLedger of another object, over the object call to a Ledger object. It checks each call as the Ledger would before it sends it, and
 * decodes each answer before its caller sees it.
 *
 * **Details**
 *
 * An append is checked by steps 1 to 7 of the Ledger's own checks, with no size limit, so an entry the Ledger refuses as `BadEntry` is refused here with the same
 * part and never crosses; `TooBig` is the Ledger object's, since only it knows its limit. A read, a wait and a list run the Ledger's own guards, with the same
 * texts. A stream name no append would take reads nothing and waits until interrupted, with no call. Every answer is decoded with the wire's schema: one that
 * does not decode, a read or a list whose answer is no stream, or a line that is no JSON, fails `BadRow`; a call that never reached the object (its promise
 * rejected), and a read or a list whose body broke, fail `Unreachable`, each with what went wrong as a hidden cause. A body is read whatever its chunk edges.
 * A wait that the Ledger object parked waits for this object's `Reader` to be woken for its stream, or for its recheck, and then asks again: a wake is a
 * hint, and the answer is always the Ledger object's own. A follow reads, waits and reads again, so its spans are its reads' and its waits'.
 *
 * Each call ends one span of kind `client`, `ledger.<call>`, with `rpc.system.name` `workers_rpc`, `rpc.method` `Ledger/<call>` and `server.address` the
 * object's name, and `error.type` the error's tag (`_OTHER` for a defect) when it failed. A read's and a list's span lasts their stream's life, and a wait's
 * covers every call it made. No stream, id, type, body or metadata goes on it: the Ledger object's own spans hold those, as children of this one, through the W3C
 * `traceparent` each call record carries. With tracing off, a record carries none.
 */
import {
  Cause,
  Context,
  type Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
  Stream,
  Tracer,
} from "effect";
import { HttpTraceContext } from "effect/http";

import type { Entry, Revision } from "../Entry.ts";
import { BadRow, EmptyTypes, type Failure, Unreachable } from "../Errors.ts";
import * as Checks from "../internal/checks.ts";
import { followByWaiting } from "../internal/follow.ts";
import { RECHECK } from "../internal/remote.ts";
import * as Spans from "../internal/spans.ts";
import { RemoteLedger } from "../Ledger.ts";
import type { Settings } from "../Settings.ts";
import { valuesOf } from "./internal/lines.ts";
import { Appended, Line, Name, Waited } from "./internal/wire.ts";
import type { Calls } from "./LedgerObject.ts";
import { ParkedWaits } from "./Parked.ts";
import { Reader } from "./Reader.ts";

/** The RPC system a stub span names: Cloudflare's own object call, which no listed value of the OpenTelemetry convention names. */
const SYSTEM = "workers_rpc";

/** The checks of an append on the caller's side: every step but the size, which is the Ledger object's. */
const NO_LIMIT: Settings = { limits: { bytes: Number.POSITIVE_INFINITY } };

/**
 * What the stub reaches of one Ledger object: the four calls, each taking the record and answering a promise of anything, since the stub decodes every
 * answer. The platform's own stub of an app's `LedgerObject` class fits it as it is.
 */
type Reached = {
  readonly [K in keyof Calls]: (call: Parameters<Calls[K]>[0]) => PromiseLike<unknown>;
};

/** A call whose promise rejected: it did not get through, or the object refused to start. */
const unreachable = (error: unknown) => new Unreachable({ cause: Redacted.make(error) });

/** The trace context a call record carries: the current span's W3C `traceparent`, or none when tracing is off. */
const traceContext: Effect.Effect<{ readonly traceparent?: string }> = Effect.map(
  Effect.option(Effect.currentSpan),
  (span) =>
    Option.isNone(span) || Context.get(span.value.annotations, Tracer.DisablePropagation)
      ? {}
      : { traceparent: HttpTraceContext.toHeaders(span.value)["traceparent"] ?? "" },
);

/** A read's or a list's answer as the values its body holds: an answer that is no stream is `BadRow`, and the body is read whatever its chunk edges. */
const bodyOf = (answer: Effect.Effect<unknown, Unreachable>): Stream.Stream<unknown, Failure> =>
  Stream.unwrap(
    Effect.map(answer, (body) =>
      body instanceof ReadableStream
        ? valuesOf(body)
        : Stream.fail(new BadRow({ cause: Redacted.make(body) })),
    ),
  );

/**
 * A decoded answer as a call of the Ledger object can give it: a success, or a failure of exactly one error of the call's union or one defect. A cause that
 * decodes but is none of these (empty, only an interrupt, two errors, an error and a defect) is no answer any call gives, so it is `BadRow` too.
 */
const possible = <A, E>(
  exit: Exit.Exit<A, E>,
  answer: unknown,
): Effect.Effect<Exit.Exit<A, E>, BadRow> => {
  if (Exit.isSuccess(exit)) {
    return Effect.succeed(exit);
  }

  const [reason, ...more] = exit.cause.reasons;

  return reason !== undefined &&
    more.length === 0 &&
    (Cause.isFailReason(reason) || Cause.isDieReason(reason))
    ? Effect.succeed(exit)
    : Effect.fail(new BadRow({ cause: Redacted.make(answer) }));
};

/** An answer decoded by the wire's `schema` and found possible, or `BadRow` holding why it is not. */
const decodedBy =
  <A, E>(schema: Schema.Decoder<Exit.Exit<A, E>>) =>
  (answer: unknown): Effect.Effect<Exit.Exit<A, E>, BadRow> =>
    Schema.decodeUnknownEffect(schema)(answer).pipe(
      Effect.mapError((error) => new BadRow({ cause: Redacted.make(error) })),
      Effect.flatMap((exit) => possible(exit, answer)),
    );

const decodeAppended = decodedBy(Appended);

const decodeWaited = decodedBy(Waited);

const decodeLine = decodedBy(Line);

const decodeName = decodedBy(Name);

/** The span options of one stub call. */
const spanOf = (call: string, name: string) => ({
  kind: "client" as const,
  attributes: { "rpc.system.name": SYSTEM, "rpc.method": `Ledger/${call}`, "server.address": name },
});

/** One call as one span, marked when it failed. */
const traced =
  (call: string, name: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.tapCause(Spans.markFailed),
      Effect.withSpan(`ledger.${call}`, spanOf(call, name)),
    );

/** One read or list as one span, for the stream's whole life, marked when it failed. */
const tracedStream =
  (call: string, name: string) =>
  <A, E, R>(stream: Stream.Stream<A, E, R>) =>
    stream.pipe(
      Stream.tapCause(Spans.markFailed),
      Stream.withSpan(`ledger.${call}`, spanOf(call, name)),
    );

/** What a read gives, as each way a read can end types it. */
type Read = Stream.Stream<Entry, EmptyTypes | Failure>;

/** What a list gives. */
type Names = Stream.Stream<string, Failure>;

/** A guard's text as the defect the Ledger dies with. */
const dieWith = (text: string) => Effect.die(new Error(text));

/** A stream of the wire's lines, each decoded: a success line is a value, and the last line, a failure or a defect, ends the stream with it. */
const linesOf = <A, E>(
  lines: Stream.Stream<unknown, Failure>,
  decode: (line: unknown) => Effect.Effect<Exit.Exit<A, E>, BadRow>,
): Stream.Stream<A, E | Failure> =>
  Stream.mapEffect(lines, (line) =>
    Effect.flatMap(decode(line), (exit): Effect.Effect<A, E> => exit),
  );

export {
  /**
   * How long a wait goes with no wake before it asks the Ledger object again, when `stub` is told nothing: as long polling's own bound (SQS's
   * `WaitTimeSeconds` is at most 20 seconds).
   *
   * @category constants
   */
  RECHECK,
} from "../internal/remote.ts";

/**
 * The RemoteLedger and the parked waits of the Ledger object named `name` in `namespace`, over the object call: `namespace.getByName(name)` on each call.
 * The platform's namespace of the app's `LedgerObject` class (`env.WORKSPACE_LEDGER`) fits `namespace` as it is. A wait parks as this object's `Reader`,
 * and asks again at each wake of its stream, or after `recheck` (`RECHECK` when left out) with none. `ParkedWaits`' wait sends one call and answers what it
 * answered.
 *
 * @category layers
 */
export const stub = (
  namespace: { readonly getByName: (name: string) => Reached },
  name: string,
  options?: { readonly recheck?: Duration.Input },
): Layer.Layer<RemoteLedger | ParkedWaits, never, Reader> =>
  Layer.effectContext(
    Effect.map(Effect.service(Reader), (reader) => {
      const recheck = options?.recheck ?? RECHECK;

      /** One wait call, decoded, with the caller's trace context. */
      const asked = (asker: string, stream: string, after: Revision) =>
        Effect.gen(function* () {
          const trace = yield* traceContext;
          const sent = yield* Effect.tryPromise({
            try: () => namespace.getByName(name).wait({ stream, after, reader: asker, ...trace }),
            catch: unreachable,
          });

          return yield* yield* decodeWaited(sent);
        });

      const remote = {
        append: (stream, id, entry, options) =>
          traced(
            "append",
            name,
          )(
            Effect.gen(function* () {
              const checked = Checks.check(stream, id, entry, options, NO_LIMIT);

              if (Result.isFailure(checked)) {
                return yield* checked.failure.refusal;
              }

              const { body, metadata, expected } = checked.success;
              const trace = yield* traceContext;
              const sent = yield* Effect.tryPromise({
                try: () =>
                  namespace.getByName(name).append({
                    stream: checked.success.stream,
                    id: checked.success.id,
                    type: checked.success.type,
                    body,
                    metadata,
                    ...(Option.isSome(expected) ? { expectedRevision: expected.value } : {}),
                    ...trace,
                  }),
                catch: unreachable,
              });

              return yield* yield* decodeAppended(sent);
            }),
          ),
        read: (stream, after, options) =>
          tracedStream(
            "read",
            name,
          )(
            Stream.unwrap(
              Effect.gen(function* (): Effect.fn.Return<Read> {
                const wrongAfter = Checks.badAfter(after);

                if (Option.isSome(wrongAfter)) {
                  return yield* dieWith(wrongAfter.value);
                }

                const told = Checks.readTypesChecked(options);

                if (Result.isFailure(told)) {
                  return yield* dieWith(told.failure);
                }

                const types = told.success;

                if (types !== undefined && types.length === 0) {
                  return Stream.fail(new EmptyTypes({}));
                }

                // A stream no append would take holds nothing.
                if (!Checks.isName(stream)) {
                  return Stream.empty;
                }

                const trace = yield* traceContext;

                return linesOf(
                  bodyOf(
                    Effect.tryPromise({
                      try: () =>
                        namespace.getByName(name).read({
                          stream,
                          after,
                          ...(types === undefined ? {} : { types: [...types] }),
                          ...trace,
                        }),
                      catch: unreachable,
                    }),
                  ),
                  decodeLine,
                );
              }),
            ),
          ),
        wait: (stream, after) =>
          traced(
            "wait",
            name,
          )(
            Effect.gen(function* () {
              const wrongAfter = Checks.badAfter(after);

              if (Option.isSome(wrongAfter)) {
                return yield* dieWith(wrongAfter.value);
              }

              // A stream no append would take never grows: its wait answers only to an interrupt, and sends nothing.
              if (!Checks.isName(stream)) {
                return yield* Effect.never;
              }

              // Ask, and while the answer is parked, wait for a wake of the stream or the recheck, then ask again. The wake is listened for before the call
              // goes, so a wake handed out before the parked answer comes back is not lost.
              for (;;) {
                const ready = yield* Effect.scoped(
                  Effect.gen(function* () {
                    const woken = yield* reader.next(stream);
                    const answer = yield* asked(reader.name, stream, after);

                    if (answer._tag === "Ready") {
                      return Option.some(answer.revision);
                    }

                    yield* Effect.timeoutOption(woken, recheck);

                    return Option.none();
                  }),
                );

                if (Option.isSome(ready)) {
                  return ready.value;
                }
              }
            }),
          ),
        streams: (prefix) =>
          tracedStream(
            "streams",
            name,
          )(
            Stream.unwrap(
              Effect.gen(function* (): Effect.fn.Return<Names> {
                const wrongPrefix = Checks.badPrefix(prefix);

                if (Option.isSome(wrongPrefix)) {
                  return yield* dieWith(wrongPrefix.value);
                }

                // A prefix with a lone surrogate starts no name a stream can have.
                if (!Checks.isText(prefix)) {
                  return Stream.empty;
                }

                const trace = yield* traceContext;

                return linesOf(
                  bodyOf(
                    Effect.tryPromise({
                      try: () => namespace.getByName(name).streams({ prefix, ...trace }),
                      catch: unreachable,
                    }),
                  ),
                  decodeName,
                );
              }),
            ),
          ),
      } satisfies Omit<RemoteLedger["Service"], "follow">;

      const parked = ParkedWaits.of({
        wait: (asker, stream, after) =>
          traced(
            "wait",
            name,
          )(
            Effect.gen(function* () {
              const wrongAfter = Checks.badAfter(after);

              if (Option.isSome(wrongAfter)) {
                return yield* dieWith(wrongAfter.value);
              }

              return yield* asked(asker, stream, after);
            }),
          ),
      });

      // A follow reads, then waits as this object's reader, then reads again: the Waker's wake ends each wait.
      const following = RemoteLedger.of({ ...remote, follow: followByWaiting(remote) });

      return Context.make(RemoteLedger, following).pipe(Context.add(ParkedWaits, parked));
    }),
  );
