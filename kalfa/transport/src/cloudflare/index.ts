/**
 * The Cloudflare entry point of `@kalfa/transport`: the gateway a Durable Object class mounts and pushes through, `serve` that builds it from three handlers, and the seam to the platform under it.
 */
/**
 * The gateway service and its builder.
 *
 * @category services
 */
export {
  /**
   * The service a Durable Object class mounts to hold sockets that sleep.
   *
   * @category services
   */
  Gateway,
  /**
   * Builds a `Gateway` from three handlers: `open`, `frame` and `closed`.
   *
   * @category layers
   */
  serve,
} from "./Gateway.ts";

export {
  /**
   * What a socket may be closed with: 1000, or 3000 to 4999.
   *
   * @category models
   */
  CloseCode,
  /**
   * What the reason of a close may be: at most 123 bytes of UTF-8.
   *
   * @category models
   */
  CloseReason,
  /**
   * The id of one connection, made by the gateway.
   *
   * @category models
   */
  ConnectionId,
  /**
   * A note that could not be saved or read.
   *
   * @category errors
   */
  NoteError,
  /**
   * A word the app gives a connection at `upgrade`, so a push can pick it: 1 to 254 bytes of UTF-8.
   *
   * @category models
   */
  Tag,
  /**
   * Who a push goes to: every open connection that carries a tag, or the one connection with an id.
   *
   * @category models
   */
  Target,
} from "./Connection.ts";

export type {
  /**
   * What a handler of `serve` is given for one socket.
   *
   * @category models
   */
  Connection,
} from "./Connection.ts";

export {
  /**
   * The service that accepts a socket the object may sleep with, and its Cloudflare Layer, made from the object's own `ctx`.
   *
   * @category services
   */
  Hibernation,
} from "./Hibernation.ts";

export type {
  /**
   * What a gateway needs of a held socket: four calls of the platform's own socket, so a class's own `ws` fits every slot.
   *
   * @category models
   */
  HeldSocket,
} from "./Hibernation.ts";
