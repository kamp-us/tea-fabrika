/**
 * The seam between a gateway and the platform: how a Durable Object accepts a socket that may sleep while it stays open, and what a gateway needs of that socket.
 *
 * **Details**
 *
 * It uses the platform's own types and nothing of any other library. `Hibernation.layer(ctx)` is the Cloudflare Layer, and `@kalfa/transport/cloudflare/memory` is a stand-in that keeps the same rules, so a gateway runs on either.
 */
import type * as cf from "@cloudflare/workers-types";
import { Context, Effect, Layer } from "effect";

// The two platform globals the Layer uses, typed by the platform. Nothing is imported for them: in Node they are never touched.
declare const WebSocketPair: typeof cf.WebSocketPair;
declare const Response: typeof cf.Response;

/**
 * What a gateway needs of a held socket: four calls of the platform's own socket.
 *
 * **Details**
 *
 * The platform's socket fits every slot as it is, so a class passes its own `ws` straight in, and the stand-in's socket is a plain object with the same four synchronous calls.
 *
 * @category models
 */
export type HeldSocket = Pick<cf.WebSocket, "send" | "close" | "serializeAttachment" | "deserializeAttachment">;

/**
 * The service that accepts a socket the object may sleep with, and finds the sockets it holds.
 *
 * **Details**
 *
 * `upgrade(tags)` accepts the socket of the request being handled with the platform tags given, and gives the `101` response to return from `fetch`, with the server's end of the socket. `find(tag)` gives every socket the object holds with a platform tag, asked of the platform on every call, so it finds them after a sleep too. Both take the platform's raw tags: the gateway has made and checked them. Its Cloudflare Layer is `Hibernation.layer(ctx)`; the stand-in's is made by `@kalfa/transport/cloudflare/memory`. The platform delivers no message to the object until `fetch` returns, so what a gateway sends before that is sent before any frame can arrive.
 *
 * @category services
 */
export class Hibernation extends Context.Service<
  Hibernation,
  {
    readonly upgrade: (tags: ReadonlyArray<string>) => Effect.Effect<readonly [cf.Response, HeldSocket]>;
    readonly find: (tag: string) => Effect.Effect<ReadonlyArray<HeldSocket>>;
  }
>()("@kalfa/transport/cloudflare/Hibernation") {
  /**
   * Layer that accepts and finds held sockets on the object's own `ctx`.
   *
   * **Details**
   *
   * `upgrade` makes a `WebSocketPair`, hands its server end to `ctx.acceptWebSocket` with the tags, and gives a `101` response holding the client end. A `ctx` that refuses the socket (the platform's limit of sockets for one object, or of tags: more than 10 distinct, or one over 256 bytes) throws, and `upgrade` dies. It makes one span, `transport.upgrade`. `find` is `ctx.getWebSockets(tag)`, which lists a socket until its close or error event has run, so a socket it gives may be closing.
   */
  static readonly layer = (
    state: Pick<cf.DurableObjectState, "acceptWebSocket" | "getWebSockets">,
  ): Layer.Layer<Hibernation> =>
    Layer.succeed(
      Hibernation,
      Hibernation.of({
        upgrade: (tags) =>
          Effect.sync(() => {
            const pair = new WebSocketPair();

            state.acceptWebSocket(pair[1], [...tags]);

            return [new Response(null, { status: 101, webSocket: pair[0] }), pair[1]] as const;
          }).pipe(Effect.withSpan("transport.upgrade")),
        find: (tag) => Effect.sync(() => state.getWebSockets(tag)),
      }),
    );
}
