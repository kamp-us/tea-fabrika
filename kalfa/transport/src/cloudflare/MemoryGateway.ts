/**
 * A stand-in Durable Object for tests: it holds a gateway as the platform does, in memory, and sleeps when told to.
 *
 * **Details**
 *
 * It keeps the platform's rules, each one proved on real workerd by the same laws. Each socket's client end is one end of `MemorySocket.pair`. The auto-response a gateway sets is kept outside the wake, so it lives through `sleep`: a message of text exactly equal to its request is answered at once with its response, on every socket the object holds, and makes no event, so no Layer is built for it; bytes and any other text are messages as before. A message is delivered as soon as the client writes it, even while an earlier slot call still runs. An attachment is stored as a `structuredClone` of its value and refused above 16,384 bytes of its JSON text in UTF-8. Attachments live through `sleep`, and memory does not. A socket is a new object for each event, which the platform does not promise (real workerd hands the same object to the events of one wake), so a gateway that keys on a socket's identity fails here. `send` throws once the server has sent its Close frame, and the close event that comes after a server close is the one real workerd gave: it comes in an event of its own, at any point after the close, with the code of the server's own Close frame, no reason, and the attachment still readable. A second close is ignored, and a close that answers the client's own Close frame sends the Close frame and gives no second event. Its socket is a plain object with the platform's four synchronous calls, so kalfa's own wrapper runs over it as it runs over the platform's: a value kept and a value read are each a clone, and a refused write throws, as the platform's does. A socket is accepted with tags as workerd takes them, read in order: a repeat counts once, but any entry once 10 distinct tags are held throws, a repeat too, and so does a tag over 256 bytes of UTF-8; then nothing is accepted. `find(tag)` lists every socket accepted with the tag, in the order accepted, through every sleep, until its close or error event has run, so a socket the server closed is listed until then.
 */
import type * as cf from "@cloudflare/workers-types";
import type { Scope } from "effect";
import { Context, Duration, Effect, Fiber, Layer, LayerRef, Option, Predicate } from "effect";
import { Socket } from "effect/socket";

import * as MemorySocket from "../MemorySocket.ts";
import { Gateway } from "./Gateway.ts";
import { Hibernation } from "./Hibernation.ts";
import type { HeldSocket } from "./Hibernation.ts";

/** The most bytes of JSON text, in UTF-8, the platform keeps for one socket's attachment. */
const ATTACHMENT_LIMIT = 16_384;

/** The most distinct tags the platform takes for one socket. */
const TAG_LIMIT = 10;

/** The most bytes of UTF-8 the platform takes for one tag. */
const TAG_BYTES = 256;

const encoder = new TextEncoder();

/** What the platform's `send` takes, as the bytes or text a memory socket writes. */
const chunkOf = (data: string | ArrayBuffer | ArrayBufferView): string | Uint8Array =>
  Predicate.isString(data)
    ? data
    : data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

/**
 * The response `upgrade` gives in the stand-in. Node refuses a `101` (it allows 200 to 599), and no law reads it, since `connect` drops it:
 * an empty `200`, typed as the platform's response.
 */
const upgraded = (): cf.Response =>
  // The one cast: Node's Response stands in for the platform's, which Node has none of; nothing reads past its status.
  new Response(null, { status: 200 }) as unknown as cf.Response;

/**
 * The server's end of one socket the object accepted, and what the platform keeps for it: its attachment, whether the server has sent its
 * Close frame, and whether the client has.
 */
class Accepted {
  readonly server: Socket.Socket;
  readonly write: Socket.Writer["write"];
  attachment: Option.Option<unknown> = Option.none();
  tags: ReadonlySet<string> = new Set();
  closed = false;
  clientClosed = false;

  constructor(server: Socket.Socket, write: Socket.Writer["write"]) {
    this.server = server;
    this.write = write;
  }

  /**
   * Takes the tags the socket is accepted with, as workerd checks them: in order, an entry that comes once 10 distinct tags are held throws,
   * a repeat too, and so does a tag over 256 bytes; a repeat before that counts once. A list it refuses throws, and the tags before stay.
   */
  tag(tags: ReadonlyArray<string>): void {
    const distinct = new Set<string>();

    for (const tag of tags) {
      if (distinct.size >= TAG_LIMIT) {
        throw new RangeError(
          `a socket takes at most ${TAG_LIMIT} tags, and no entry after the last of them`,
        );
      }

      if (TAG_BYTES < encoder.encode(tag).length) {
        throw new RangeError(`a tag holds at most ${TAG_BYTES} bytes`);
      }

      distinct.add(tag);
    }

    this.tags = distinct;
  }

  /** Keeps a clone of `value`. A value the platform cannot clone, or one that holds too many bytes, throws, and the value kept before stays. */
  keep(value: unknown): void {
    const clone: unknown = structuredClone(value);

    if (encoder.encode(JSON.stringify(clone)).length > ATTACHMENT_LIMIT) {
      throw new RangeError(`an attachment holds at most ${ATTACHMENT_LIMIT} bytes`);
    }

    this.attachment = Option.some(clone);
  }

  /** A clone of what is kept, or null when nothing is. */
  read(): unknown {
    return Option.match(this.attachment, {
      onNone: () => null,
      onSome: (kept) => structuredClone(kept),
    });
  }
}

/** The socket the request being handled brought, which the platform gives to `fetch` and this gives to `Hibernation.upgrade`. */
class Incoming extends Context.Service<Incoming, Accepted>()(
  "@kalfa/transport/cloudflare/MemoryGateway.Incoming",
) {}

/**
 * One client connecting, one socket accepted outside the gateway, a call of the gateway outside any socket event, the object sleeping, and a
 * socket the platform reports broken: what a test does to a Durable Object that holds a gateway.
 *
 * @category models
 */
export interface MemoryGateway {
  /** One client connecting, as the app's route would call `gateway.upgrade(options)`; the client's end is a socket. */
  readonly connect: (
    options?: Parameters<Gateway["Service"]["upgrade"]>[0],
  ) => Effect.Effect<Socket.Socket, never, Scope.Scope>;
  /** A socket accepted outside the gateway with no tags and no attachment of its own, as another part of the class would hold. */
  readonly stranger: Effect.Effect<Socket.Socket, never, Scope.Scope>;
  /** A socket accepted outside the gateway with the raw platform tags given and no attachment; tags the platform refuses make it die. */
  readonly accept: (
    tags: ReadonlyArray<string>,
  ) => Effect.Effect<Socket.Socket, never, Scope.Scope>;
  /** A call the class makes of its gateway outside any socket event (an alarm, an RPC method, a plain `fetch`), in the current wake. */
  readonly call: <A, E, R>(
    use: (gateway: Gateway["Service"]) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
  /** The object sleeps: the gateway's Layer and all its memory are dropped, and built again on the next event. Sockets and attachments stay. */
  readonly sleep: Effect.Effect<void>;
  /** The platform reports the client's socket broken: the object gets an error event, and the client's end closes abnormally. Only this stand-in can say it. */
  readonly drop: (socket: Socket.Socket) => Effect.Effect<void>;
}

/**
 * Holds a gateway in a stand-in Durable Object, until the scope ends.
 *
 * **Details**
 *
 * The gateway's Layer is built when the first event comes and again after each `sleep`. Its `Hibernation` is the stand-in's, which accepts the socket of the `connect` that is running `upgrade`. It makes one span, `transport.upgrade`, as the Cloudflare Layer does.
 *
 * @category constructors
 */
export const make = (
  gateway: Layer.Layer<Gateway, never, Hibernation>,
): Effect.Effect<MemoryGateway, never, Scope.Scope> =>
  Effect.gen(function* () {
    const object = yield* Effect.scope;
    // The clients' ends, so that `drop` finds the server's end of the one it is given.
    const clients = new WeakMap<Socket.Socket, Accepted>();
    // Every socket the platform holds, in the order accepted: kept outside the wake, so a sleep keeps it, as the platform does.
    const listed = new Set<Accepted>();

    const accepting = (server: Socket.Socket) =>
      Effect.map(server.writer, (writer) => new Accepted(server, writer.write));

    /** Starts an effect as its own event, which the platform runs apart from the call that caused it. */
    const later = (effect: Effect.Effect<void>) => Effect.asVoid(Effect.forkIn(effect, object));

    /** A call of the gateway as it is now built: one event of the platform on a socket, or a call the class makes outside any event. */
    const event = <A, E, R>(use: (gateway: Gateway["Service"]) => Effect.Effect<A, E, R>) =>
      Effect.flatMap(Gateway, use).pipe(Effect.provide(wake.get));

    /** A close or error event: once it has run, the platform no longer lists the socket. */
    const lastEvent = (
      accepted: Accepted,
      use: (gateway: Gateway["Service"]) => Effect.Effect<void>,
    ) =>
      event(use).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            listed.delete(accepted);
          }),
        ),
      );

    /** Accepts a socket with its tags, as `ctx.acceptWebSocket` does: tags the platform refuses throw, and the socket is not accepted. */
    const take = (accepted: Accepted, tags: ReadonlyArray<string>) =>
      Effect.andThen(
        Effect.sync(() => {
          accepted.tag(tags);
          listed.add(accepted);
        }),
        listen(accepted),
      );

    // The object's auto-response, as the platform keeps it: outside the wake, so a sleep keeps it, and one pair at a time.
    let autoResponse: Option.Option<readonly [request: string, response: string]> = Option.none();

    /** The response the platform sends for a chunk: only text, compared exactly, and never bytes. */
    const autoAnswer = (chunk: string | Uint8Array): Option.Option<string> =>
      Option.flatMap(autoResponse, ([request, response]) =>
        Predicate.isString(chunk) && chunk === request ? Option.some(response) : Option.none(),
      );

    // The services `make` ran with: a call of the socket made outside any fiber runs its effects with them.
    const services = yield* Effect.context<never>();

    /** The services of the fiber that made a synchronous call of the socket, so what the call starts runs under the caller's tracer. */
    const caller = () => Fiber.getCurrent()?.context ?? services;

    /** Runs an effect to its end, at once, from a synchronous call of the socket. */
    const now = (effect: Effect.Effect<void>) => Effect.runSyncWith(caller())(effect);

    /** Starts an event from a synchronous call of the socket: it runs after the call returns, as the platform delivers it. */
    const soon = (effect: Effect.Effect<void>) => {
      Effect.runForkWith(caller())(later(effect));
    };

    /** A socket as an event gets it: a new object each time, over the one the object accepted, with the platform's four synchronous calls. */
    const held = (accepted: Accepted): HeldSocket => ({
      send: (data) => {
        if (accepted.closed) {
          throw new TypeError("send() after the server sent its Close frame");
        }

        now(Effect.orDie(accepted.write(chunkOf(data))));
      },
      close: (code = 1000, reason = "") => {
        if (accepted.closed) {
          return;
        }

        accepted.closed = true;

        now(Effect.orDie(accepted.write(new Socket.CloseEvent(code, reason))));

        // The client's Close frame comes back as an event of its own, which may be delivered at any point after the close: with the
        // server's code and no reason, whatever the server sent. When the client's Close frame came first, it was that event, and this is
        // only the answer.
        if (!accepted.clientClosed) {
          soon(
            lastEvent(accepted, (gateway) =>
              gateway.webSocketClose(held(accepted), code, "", true),
            ),
          );
        }
      },
      serializeAttachment: (value: unknown) => {
        accepted.keep(value);
      },
      deserializeAttachment: () => accepted.read(),
    });

    /** Reads the server's end until it closes, and gives each message to the gateway at once, as its own event. */
    const listen = (accepted: Accepted) =>
      Effect.scoped(
        Effect.gen(function* () {
          const { pull } = yield* accepted.server.reader;

          return yield* Effect.forever(
            Effect.gen(function* () {
              for (const chunk of yield* pull) {
                const answer = autoAnswer(chunk);

                // No ping is read after the server's close: the close fails both ends' reads, and a ping in the batch of the message
                // that leads to the close is answered before that message's event runs.
                if (Option.isSome(answer)) {
                  yield* Effect.orDie(accepted.write(answer.value));
                  continue;
                }

                yield* later(
                  event((gateway) =>
                    gateway.webSocketMessage(
                      held(accepted),
                      Predicate.isString(chunk) ? chunk : Uint8Array.from(chunk).buffer,
                    ),
                  ),
                );
              }
            }),
          );
        }),
      ).pipe(
        // The client closed: the one close event, with its code and reason. A close the server sent has its own event, above.
        Effect.catchReason("SocketError", "SocketCloseError", ({ code, closeReason }) =>
          accepted.closed
            ? Effect.void
            : Effect.andThen(
                Effect.sync(() => {
                  accepted.clientClosed = true;
                }),
                lastEvent(accepted, (gateway) =>
                  gateway.webSocketClose(held(accepted), code, closeReason ?? "", true),
                ),
              ),
        ),
        Effect.orDie,
        Effect.forkIn(object),
        Effect.asVoid,
      );

    const hibernation = Hibernation.of({
      upgrade: Effect.fn("transport.upgrade")(function* (tags) {
        const accepted = yield* Effect.orDie(
          Effect.flatMap(Effect.serviceOption(Incoming), Effect.fromOption),
        );

        yield* take(accepted, tags);

        return [upgraded(), held(accepted)] as const;
      }),
      find: (tag) =>
        Effect.sync(() =>
          Array.from(listed)
            .filter((accepted) => accepted.tags.has(tag))
            .map(held),
        ),
      autoRespond: (request, response) =>
        Effect.sync(() => {
          autoResponse = Option.some([request, response]);
        }),
    });

    const wake = yield* LayerRef.make(
      Layer.provide(gateway, Layer.succeed(Hibernation, hibernation)),
      {
        idleTimeToLive: Duration.infinity,
      },
    );

    const open = Effect.gen(function* () {
      const [client, server] = yield* MemorySocket.pair;
      const accepted = yield* accepting(server);

      clients.set(client, accepted);

      return [client, accepted] as const;
    });

    const accept = (tags: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const [client, accepted] = yield* open;

        yield* take(accepted, tags);

        return client;
      });

    return {
      connect: (options) =>
        Effect.gen(function* () {
          const [client, accepted] = yield* open;

          yield* Effect.asVoid(
            Effect.flatMap(Gateway, (gateway) => gateway.upgrade(options)).pipe(
              Effect.provideService(Incoming, accepted),
              Effect.provide(wake.get),
            ),
          );

          return client;
        }),
      stranger: accept([]),
      accept,
      call: event,
      sleep: wake.invalidate,
      drop: (client) =>
        Effect.gen(function* () {
          const accepted = yield* Effect.orDie(Effect.fromNullishOr(clients.get(client)));

          accepted.closed = true;
          yield* Effect.orDie(accepted.write(new Socket.CloseEvent(1006, "")));
          yield* later(
            lastEvent(accepted, (gateway) =>
              gateway.webSocketError(held(accepted), new Error("the connection broke")),
            ),
          );
        }),
    };
  });
