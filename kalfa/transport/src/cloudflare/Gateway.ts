/**
 * The gateway: the four calls a Durable Object class hands to the platform to hold sockets that sleep, `push`, which the class calls from its own methods outside any socket event, and `serve`, which builds them from three handlers.
 *
 * **Details**
 *
 * The slots take the platform's own socket, so a plain class passes its own `ws` straight in, and nothing here names a class. `serve` keeps no memory of a connection but a lock, since the object sleeps between frames: the id, the note and the frame count live in the socket's attachment, and a push finds its sockets by asking the platform.
 */
import type * as cf from "@cloudflare/workers-types";
import {
  Cause,
  Clock,
  Context,
  Effect,
  Exit,
  Layer,
  Match,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
  Semaphore,
} from "effect";
import type { Tracer } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Socket } from "effect/socket";

import { Format, Transport } from "../index.ts";
import type { Frame, FormatError } from "../index.ts";
import * as Message from "../internal/message.ts";
import { CloseCode, CloseReason, ConnectionId, NoteError, Tag, Target } from "./Connection.ts";
import type { Connection } from "./Connection.ts";
import type { HeldSocket } from "./Hibernation.ts";
import { Hibernation } from "./Hibernation.ts";
import { attach } from "./internal/attachment.ts";
import type { Attached, AttachmentError } from "./internal/attachment.ts";
import * as Held from "./internal/held.ts";

/**
 * The service a Durable Object class mounts to hold sockets: one slot for each thing the platform calls.
 *
 * **Details**
 *
 * `upgrade(options)` is for the class's `fetch`, once the app has routed and checked the request; `traceFrames: false` says the connection carries spans, whose frames make no span of their own, and `tags` are the words a push picks the connection by: at most 9 distinct, set once, since the platform cannot change a socket's tags later. `push(to, schema, value)` sends one value, as one frame, to every open connection the target picks, from a method of the class that runs outside any socket event: `fetch`, an alarm or an RPC method. A handler of `serve` cannot reach it, since `serve`'s Layer is the `Gateway`. `webSocketMessage`, `webSocketClose` and `webSocketError` are for the class's slots of the same names. A socket may be the same object for each event of one wake (real workerd) or a new one (the stand-in, and every wake after a sleep), so a gateway never keys on a socket's identity.
 *
 * @category services
 */
export class Gateway extends Context.Service<
  Gateway,
  {
    readonly upgrade: (options?: {
      readonly traceFrames?: boolean;
      readonly tags?: ReadonlyArray<Tag>;
    }) => Effect.Effect<cf.Response>;
    readonly push: <S extends Schema.Top>(
      to: Target,
      schema: S,
      value: S["Type"],
    ) => Effect.Effect<void, FormatError, S["EncodingServices"]>;
    readonly webSocketMessage: (
      socket: HeldSocket,
      message: string | ArrayBuffer,
    ) => Effect.Effect<void>;
    readonly webSocketClose: (
      socket: HeldSocket,
      code: number,
      reason: string,
      wasClean: boolean,
    ) => Effect.Effect<void>;
    readonly webSocketError: (socket: HeldSocket, cause: unknown) => Effect.Effect<void>;
  }
>()("@kalfa/transport/cloudflare/Gateway") {}

/** The most distinct tags an app gives one connection: the platform's 10, less the connection's own id. */
const MOST_TAGS = 9;

/** The options `upgrade` takes, checked when it runs: a value a cast lets through dies there, before any socket is accepted. */
const Options = Schema.Struct({
  traceFrames: Schema.optionalKey(Schema.Boolean),
  tags: Schema.optionalKey(
    Schema.Array(Tag).check(
      Schema.makeFilter((tags: ReadonlyArray<Tag>) => new Set(tags).size <= MOST_TAGS),
    ),
  ),
});

const checkOptions = Schema.decodeUnknownEffect(Options);

/** A push's target, checked when it runs, as the options are. */
const checkTarget = Schema.decodeUnknownEffect(Target);

/** The platform tag an app's tag is stored as: the gateway owns the platform's tag space, so an app tag and an id never meet. */
const appTag = (tag: Tag): string => `t:${tag}`;

/** The platform tag a connection's id is stored as. */
const idTag = (id: string): string => `c:${id}`;

/** The platform tag a push finds its sockets by. */
const platformTag = (to: Target): string =>
  Target.match(to, { tag: ({ tag }) => appTag(tag), connection: ({ id }) => idTag(id) });

/** Whether a connection is one a push picks: any for a tag, and for an id only the connection with it, since another part of the class may tag a socket `c:<id>` itself. */
const picks = (to: Target, id: string): boolean =>
  Target.match(to, { tag: () => true, connection: (target) => target.id === id });

/** What a push did with one socket the platform gave it. */
type Delivery = "sent" | "skipped" | "dropped";

/** The code of a close the gateway sends for a handler that failed or a socket it does not know. */
const INTERNAL_ERROR = 1011;

/** The code of the close event of a socket the platform reports broken. */
const ABNORMAL = 1006;

/** Who started the end of a connection: its handler (`close`), a handler that failed or died, the client's close, or the platform's error event. */
type CloseOrigin = "app" | "failure" | "client" | "error";

/** Whether the gateway itself closes the socket for an end: it does for its own ends, and the platform has closed already for the others. */
const closesSocket = (origin: CloseOrigin): boolean => origin === "app" || origin === "failure";

/** What a refused event fails its span with. It names nothing of the socket. */
class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {},
) {}

/** A frame as the text it carries: bytes are read as text, a decoder for each frame, so a character cut at the end of one is no part of the next. */
const frameText = (message: string | ArrayBuffer): Frame =>
  Predicate.isString(message) ? message : new TextDecoder().decode(message);

/** Leaves an event on the current span, if there is one. */
const event = (name: string): Effect.Effect<void> =>
  Effect.flatMap(Effect.option(Effect.currentSpan), (found) =>
    Option.match(found, {
      onNone: () => Effect.void,
      onSome: (span) =>
        Effect.flatMap(Clock.currentTimeNanos, (now) =>
          Effect.sync(() => {
            span.event(name, now);
          }),
        ),
    }),
  );

/** The reason of a failed attachment call, as the note's own words. */
const noteReason = (error: AttachmentError): NoteError["reason"] =>
  Match.value(error.reason).pipe(
    Match.withReturnType<NoteError["reason"]>(),
    Match.when("encode", () => "encode"),
    Match.when("write", () => "write"),
    Match.orElse(() => "decode"),
  );

const noteError = (error: AttachmentError): NoteError =>
  new NoteError({ reason: noteReason(error), cause: Redacted.make(error) });

/**
 * What `serve` takes: the three handlers, and the note's schema.
 *
 * @category models
 */
export interface ServeOptions<S extends Schema.Top, E, R> {
  /** The saved note's schema; with none given the note is always `None` and no `save` type checks. */
  readonly note?: S;
  /** Runs once, before any frame, after the socket is accepted. What it sends is sent before any frame can arrive. */
  readonly open?: (connection: Connection<S["Type"]>) => Effect.Effect<void, E, R>;
  /** Runs once for each frame, one at a time and in order. */
  readonly frame: (connection: Connection<S["Type"]>, frame: Frame) => Effect.Effect<void, E, R>;
  /** Runs once when the connection ends, whoever ends it. */
  readonly closed?: (
    connection: Connection<S["Type"]>,
    event: Socket.CloseEvent,
  ) => Effect.Effect<void, E, R>;
}

/**
 * Layer that gives a `Gateway` from three handlers: `open` once, `frame` once for each frame, and `closed` once.
 *
 * **Details**
 *
 * The Layer sets the object's auto-response to Transport's ping and pong (`Transport.pingFrames`), so the platform answers a client's ping itself, awake or asleep, and `frame` never sees one; a class that sets an auto-response of its own replaces it. The handlers' errors and needs are joined, and the Layer's own error is `never`: a handler that fails or dies closes the connection with 1011 and no reason, runs `closed` once, and the platform sees every event succeed. A close the handler starts with `connection.close` runs `closed` in the same wake, and the platform's later close event runs nothing more. Each `open`, `frame`, `closed` and refusal runs in one span named `transport.serve`, which says its event and connection, and on `closed` the frame count, the close code and who started the end (`app`, `client`, `failure` or `error`); a frame's span is a child of the trace the frame carries. A connection upgraded with `traceFrames: false` runs its frames with the tracer off and counts them on the `closed` span. A push runs in one span, `transport.push`, a child of the caller's, which says who it went to (`tag` or `connection`) and how many sockets it found, sent to, skipped and dropped, and never a tag, an id or the value; the frame carries that span's trace.
 *
 * @category layers
 */
export const serve = <S extends Schema.Top = typeof Schema.Never, E = never, R = never>(
  options: ServeOptions<S, E, R>,
): Layer.Layer<
  Gateway,
  never,
  Hibernation | Format | R | S["EncodingServices"] | S["DecodingServices"]
> =>
  Layer.effect(
    Gateway,
    Effect.gen(function* () {
      const hibernation = yield* Hibernation;
      const format = yield* Format;

      // The platform answers the client's ping with the pong itself, awake or asleep, so no handler sees a ping and no ping wakes the object.
      // Set at each build, so a new deploy sets it again before its first socket; the platform keeps it through a sleep.
      const { ping, pong } = yield* Transport.pingFrames;
      yield* hibernation.autoRespond(ping, pong);

      const context = yield* Effect.context<R | S["EncodingServices"] | S["DecodingServices"]>();

      const schema: Schema.Codec<
        S["Type"],
        S["Encoded"],
        S["DecodingServices"],
        S["EncodingServices"]
      > = options.note ?? Schema.Never;

      const locks = new Map<string, Semaphore.Semaphore>();

      // The ids of connections whose closing mark could not be written: the mark is how a later event knows `closed` has run, and without it
      // this wake's own memory must say so. A sleep drops it, and only a failed write puts an id here, so it stays small.
      const unmarked = new Set<string>();

      const isClosing = (state: typeof Held.State.Type): boolean =>
        state.closing || unmarked.has(state.id);

      const lockFor = (id: string): Semaphore.Semaphore => {
        const held = locks.get(id);

        if (held !== undefined) {
          return held;
        }

        const made = Semaphore.makeUnsafe(1);
        locks.set(id, made);

        return made;
      };

      /** Runs one handler call in its `transport.serve` span, with the tracer on whatever the caller's tracer is, and says how it ended. */
      const spanned = <A>(
        name: "open" | "frame" | "closed" | "refused",
        attributes: Readonly<Record<string, unknown>>,
        run: Effect.Effect<A, E | Refused, R>,
        parent?: Tracer.AnySpan,
      ) =>
        Effect.exit(
          Effect.provideContext(
            Effect.withTracerEnabled(
              Effect.withSpan(run, "transport.serve", {
                attributes: { "kalfa.transport.event": name, ...attributes },
                parent,
              }),
              true,
            ),
            context,
          ),
        );

      const connectionFor = (socket: Attached, id: string): Connection<S["Type"]> => ({
        id: ConnectionId.make(id),
        send: (frame) =>
          socket.send(frame).pipe(Effect.catchDefect(() => event("transport.send.dropped"))),
        close: (code, reason) =>
          closeBy(socket, code ?? CloseCode.make(1000), reason ?? CloseReason.make("")),
        // Each call reads the attachment when it runs, and not when the handler is given the Connection: the note a handler saves is the note it reads next.
        note: Effect.suspend(() =>
          Held.readNote(socket, schema).pipe(
            Effect.map((held) => ("note" in held ? Option.some(held.note) : Option.none())),
            Effect.mapError(noteError),
            Effect.provideContext(context),
          ),
        ),
        save: (value) =>
          Effect.suspend(() =>
            Held.read(socket).pipe(
              Effect.flatMap(({ note: _kept, ...state }) =>
                Held.writeNote(socket, schema, state, value),
              ),
              Effect.mapError(noteError),
              Effect.provideContext(context),
            ),
          ),
      });

      /** Ends a connection for a handler or a client: marks it closing, closes the socket if the platform has not, and runs `closed` once. */
      const finish = (
        socket: Attached,
        state: typeof Held.State.Type,
        code: number,
        reason: string,
        origin: CloseOrigin,
      ) =>
        Effect.gen(function* () {
          yield* Effect.catchCause(Held.write(socket, { ...state, closing: true }), () =>
            Effect.sync(() => {
              unmarked.add(state.id);
            }),
          );

          if (closesSocket(origin)) {
            yield* socket.close(code, reason).pipe(Effect.catchDefect(() => Effect.void));
          }

          if (options.closed !== undefined) {
            const closed = options.closed;

            yield* spanned(
              "closed",
              {
                "kalfa.transport.connection": state.id,
                "kalfa.transport.frames": state.frames,
                "kalfa.transport.close.code": code,
                "kalfa.transport.close.origin": origin,
              },
              closed(connectionFor(socket, state.id), new Socket.CloseEvent(code, reason)),
            );
          }

          locks.delete(state.id);
        });

      /** A close the app asks for with `connection.close`: nothing happens if the connection is already closing. */
      const closeBy = (socket: Attached, code: number, reason: string) =>
        Effect.suspend(() =>
          Held.read(socket).pipe(
            Effect.flatMap((state) =>
              isClosing(state) ? Effect.void : finish(socket, state, code, reason, "app"),
            ),
            Effect.catchCause(() => Effect.void),
          ),
        );

      /** A handler's exit: a failure or a defect closes the connection with 1011 and no reason, and `closed` runs once. */
      const afterHandler = (
        socket: Attached,
        state: typeof Held.State.Type,
        exit: Exit.Exit<unknown, unknown>,
      ) =>
        Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)
          ? Effect.flatMap(Held.read(socket), (now) =>
              isClosing(now) ? Effect.void : finish(socket, now, INTERNAL_ERROR, "", "failure"),
            ).pipe(Effect.catchCause(() => finish(socket, state, INTERNAL_ERROR, "", "failure")))
          : Effect.void;

      /** An event on a socket this gateway did not accept, or whose attachment it cannot read: one span with a failure status, and no handler. */
      const refuse = (socket: Attached, closeSocket: boolean) =>
        Effect.gen(function* () {
          yield* spanned("refused", {}, Effect.fail(new Refused()));

          if (closeSocket) {
            yield* socket.close(INTERNAL_ERROR, "").pipe(Effect.catchDefect(() => Effect.void));
          }
        });

      /** The client closed, or the platform reports the socket broken: `closed` runs once, unless the gateway closed first. */
      const ended = (socket: Attached, code: number, reason: string, origin: "client" | "error") =>
        Effect.flatMap(Effect.result(Held.read(socket)), (found) =>
          Result.isFailure(found)
            ? refuse(socket, false)
            : lockFor(found.success.id).withPermits(1)(
                Effect.flatMap(Held.read(socket), (state) =>
                  isClosing(state)
                    ? event("transport.close.after")
                    : finish(socket, state, code, reason, origin),
                ),
              ),
        ).pipe(Effect.catchCause(() => Effect.void));

      /**
       * What a push does with one socket the platform listed: one the gateway did not accept, or whose state it cannot read, is skipped and never
       * closed, since no event of it came; one that is closing, or is not the connection an id target names, is skipped; any other gets the
       * frame, and a send that throws is dropped.
       */
      const deliver = (held: HeldSocket, to: Target, frame: Frame): Effect.Effect<Delivery> => {
        const socket = attach(held);

        return Effect.flatMap(Effect.result(Held.read(socket)), (found) =>
          Result.isFailure(found) || isClosing(found.success) || !picks(to, found.success.id)
            ? Effect.succeed<Delivery>("skipped")
            : socket.send(frame).pipe(
                Effect.as<Delivery>("sent"),
                Effect.catchDefect(() => Effect.succeed<Delivery>("dropped")),
              ),
        );
      };

      return Gateway.of({
        push: Effect.fn("transport.push")(function* <S extends Schema.Top>(
          to: Target,
          schema: S,
          value: S["Type"],
        ) {
          const target = yield* Effect.orDie(checkTarget(to));

          yield* Effect.annotateCurrentSpan("kalfa.transport.push.to", target._tag);

          const frame = yield* Message.send("value")(schema)({
            value,
            trace: yield* Message.currentTrace,
          }).pipe(Effect.provideService(Format, format));

          const sockets = yield* hibernation.find(platformTag(target));
          const counts: Record<Delivery, number> = { sent: 0, skipped: 0, dropped: 0 };

          // No lock: a push waits for no handler, and one started inside a handler's own effect would wait for itself. A send is one
          // synchronous call of the platform, so the frames of one socket still go out in the order they were sent.
          for (const held of sockets) {
            counts[yield* deliver(held, target, frame)] += 1;
          }

          yield* Effect.annotateCurrentSpan({
            "kalfa.transport.push.found": sockets.length,
            "kalfa.transport.push.sent": counts.sent,
            "kalfa.transport.push.skipped": counts.skipped,
            "kalfa.transport.push.dropped": counts.dropped,
          });
        }),
        upgrade: (given) =>
          Effect.gen(function* () {
            const checked = yield* Effect.orDie(
              checkOptions(given ?? {}, { onExcessProperty: "error" }),
            );

            const id = yield* SecureRandom.SecureRandom.use((random) => random.uuidV4()).pipe(
              Effect.provide(SecureRandom.layerWebCrypto),
            );

            // The id first, then the app's tags, each once: the platform keeps a socket's tags as it is accepted, and never changes them.
            const [response, held] = yield* hibernation.upgrade([
              idTag(id),
              ...Array.from(new Set(checked.tags), appTag),
            ]);
            const socket = attach(held);

            const state = {
              id,
              traceFrames: checked.traceFrames ?? true,
              closing: false,
              frames: 0,
            };

            yield* Effect.orDie(Held.write(socket, state));

            if (options.open !== undefined) {
              const open = options.open;

              yield* spanned(
                "open",
                { "kalfa.transport.connection": id },
                open(connectionFor(socket, id)),
              ).pipe(
                Effect.flatMap((exit) => afterHandler(socket, state, exit)),
                Effect.catchCause(() => Effect.void),
              );
            }

            return response;
          }),
        webSocketMessage: (held, message) => {
          const socket = attach(held);

          return Effect.flatMap(Effect.result(Held.read(socket)), (found) =>
            Result.isFailure(found)
              ? refuse(socket, true)
              : lockFor(found.success.id).withPermits(1)(
                  Effect.gen(function* () {
                    const state = yield* Held.read(socket);

                    if (isClosing(state)) {
                      return;
                    }

                    const frame = frameText(message);

                    const parent = yield* format.read(frame).pipe(
                      Effect.map((read) => read.trace),
                      Effect.orElseSucceed(() => Option.none<Tracer.ExternalSpan>()),
                    );

                    const counted = { ...state, frames: state.frames + 1 };

                    // A count that cannot be written (the note filled the attachment as the count gained a digit) is a frame that cannot be handled:
                    // it ends the connection as a failed handler does, and leaves a refused span, so no frame vanishes with the ones after it.
                    const written = yield* Effect.result(Held.write(socket, counted));

                    if (Result.isFailure(written)) {
                      yield* afterHandler(
                        socket,
                        state,
                        yield* spanned("refused", {}, Effect.fail(new Refused())),
                      );

                      return;
                    }

                    const handled = connectionFor(socket, state.id);

                    const exit = state.traceFrames
                      ? yield* spanned(
                          "frame",
                          { "kalfa.transport.connection": state.id },
                          options.frame(handled, frame),
                          Option.getOrUndefined(parent),
                        )
                      : yield* options
                          .frame(handled, frame)
                          .pipe(
                            Effect.withTracerEnabled(false),
                            Effect.provideContext(context),
                            Effect.exit,
                          );

                    yield* afterHandler(socket, counted, exit);
                  }),
                ),
          ).pipe(Effect.catchCause(() => Effect.void));
        },
        webSocketClose: (held, code, reason) => ended(attach(held), code, reason, "client"),
        webSocketError: (held) => ended(attach(held), ABNORMAL, "", "error"),
      });
    }),
  );
