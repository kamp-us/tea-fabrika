/**
 * The held connection: what a handler of `serve` is given for one socket, and the values it takes.
 *
 * **Details**
 *
 * A `Connection` is a small record of calls, not a socket: the gateway sleeps between frames and builds it again for each event, so a handler keeps nothing of it in memory. The id and the note live in the socket's attachment.
 */
import * as Hidden from "@kalfa/diagnostics/Hidden";
import { Schema } from "effect";
import type { Effect, Option } from "effect";

import type { Frame } from "../index.ts";

/**
 * Schema for the id of one connection, made by the gateway when the socket is accepted.
 *
 * **Details**
 *
 * It is the same in `open`, in every `frame` and in `closed`, across every sleep, and a reconnect gets a new one.
 *
 * @category models
 */
export const ConnectionId = Schema.String.pipe(Schema.brand("@kalfa/transport/ConnectionId"));

/**
 * The id of one connection.
 *
 * @category models
 */
export type ConnectionId = typeof ConnectionId.Type;

const isCloseCode = (code: number): boolean => code === 1000 || (code >= 3000 && code <= 4999);

/**
 * Schema for a code a socket may be closed with: 1000, or 3000 to 4999, as RFC 6455 and the platform allow a server to send.
 *
 * @category models
 */
export const CloseCode = Schema.Int.check(
  Schema.makeFilter((code: number) => isCloseCode(code)),
).pipe(Schema.brand("@kalfa/transport/CloseCode"));

/**
 * A code a socket may be closed with.
 *
 * @category models
 */
export type CloseCode = typeof CloseCode.Type;

const encoder = new TextEncoder();

/**
 * Schema for the reason of a close: at most 123 bytes of UTF-8, RFC 6455's limit.
 *
 * @category models
 */
export const CloseReason = Schema.String.check(
  Schema.makeFilter((reason: string) => encoder.encode(reason).length <= 123),
).pipe(Schema.brand("@kalfa/transport/CloseReason"));

/**
 * A reason a socket may be closed with.
 *
 * @category models
 */
export type CloseReason = typeof CloseReason.Type;

/** The most bytes of UTF-8 an app's tag holds: the platform's 256, less the two of the gateway's `t:` prefix. */
const TAG_BYTES = 254;

/**
 * Schema for a tag: a word the app gives a connection at `upgrade`, so a push can pick it later. It is 1 to 254 bytes of UTF-8.
 *
 * **Details**
 *
 * The platform stores it as `t:<tag>`, beside the connection's own `c:<id>`, so an app's tag never reaches a connection by its id.
 *
 * @category models
 */
export const Tag = Schema.String.check(
  Schema.makeFilter((tag: string) => {
    const bytes = encoder.encode(tag).length;

    return bytes >= 1 && bytes <= TAG_BYTES;
  }),
).pipe(Schema.brand("@kalfa/transport/Tag"));

/**
 * A tag a connection carries.
 *
 * @category models
 */
export type Tag = typeof Tag.Type;

/**
 * Schema for who a push goes to: every open connection that carries a tag, or the one connection with an id.
 *
 * @category models
 */
export const Target = Schema.TaggedUnion({
  tag: { tag: Tag },
  connection: { id: ConnectionId },
});

/**
 * Who a push goes to.
 *
 * @category models
 */
export type Target = typeof Target.Type;

/**
 * A note that could not be saved or read, and why.
 *
 * **Details**
 *
 * `encode` is a note that does not fit its schema, `decode` is a saved note the schema no longer reads, and `write` is the platform refusing the attachment (too large). The cause is hidden, since the platform's error can quote the note: read it on purpose with `Redacted.value`.
 *
 * @category errors
 */
export class NoteError extends Schema.TaggedError<NoteError, { readonly brand: unique symbol }>()(
  "NoteError",
  {
    reason: Schema.Literals(["encode", "decode", "write"]),
    cause: Hidden.Cause,
  },
) {}

/**
 * What a handler of `serve` is given for one socket.
 *
 * **Details**
 *
 * `send` after the connection ended does nothing and fails nothing. `close` runs `closed` once, in the same wake, and uses 1000 when it is given no code. `note` is `None` until the first `save`, and `save` leaves the note before it when it fails.
 *
 * @category models
 */
export interface Connection<N> {
  readonly id: ConnectionId;
  readonly send: (frame: Frame) => Effect.Effect<void>;
  readonly close: (code?: CloseCode, reason?: CloseReason) => Effect.Effect<void>;
  readonly note: Effect.Effect<Option.Option<N>, NoteError>;
  readonly save: (note: N) => Effect.Effect<void, NoteError>;
}
