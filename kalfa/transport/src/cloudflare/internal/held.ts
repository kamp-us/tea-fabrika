/**
 * @internal
 *
 * What `serve` keeps in a socket's attachment: the connection's id, whether its frames are traced, whether it is closing, how many frames it handled, and its note.
 */
import type * as Cloudflare from "@alchemy.run/cloudflare";
import { Schema } from "effect";
import type { Effect } from "effect";

/** The two calls of a held socket that the attachment needs. */
type AttachedSocket = Pick<Cloudflare.WebSocket, "getAttachment" | "setAttachment">;

/**
 * The attachment as the gateway's own state reads it: the note is any JSON, since the gateway does not know its schema here and a note it cannot read is no reason to refuse the connection.
 *
 * @internal
 */
export const State = Schema.Struct({
  id: Schema.String,
  traceFrames: Schema.Boolean,
  closing: Schema.Boolean,
  frames: Schema.Int,
  note: Schema.optionalKey(Schema.Json),
});

/**
 * The attachment with the note under the app's own schema, in its JSON form, so what the platform clones is what the schema writes.
 *
 * @internal
 */
export const Held = <A, RD, RE>(note: Schema.Codec<A, unknown, RD, RE>) =>
  Schema.Struct({
    id: Schema.String,
    traceFrames: Schema.Boolean,
    closing: Schema.Boolean,
    frames: Schema.Int,
    note: Schema.optionalKey(Schema.toCodecJson(note)),
  });

/**
 * Reads the gateway's state from a socket's attachment.
 *
 * @internal
 */
export const read = (socket: AttachedSocket) => socket.getAttachment(State);

/**
 * Writes the gateway's state to a socket's attachment, keeping the note it holds.
 *
 * @internal
 */
export const write = (
  socket: AttachedSocket,
  state: typeof State.Type,
): Effect.Effect<void, Cloudflare.WebSocketAttachmentError> => socket.setAttachment(State, state);

/**
 * Reads the attachment with the note under the app's schema.
 *
 * @internal
 */
export const readNote = <A, RD, RE>(socket: AttachedSocket, note: Schema.Codec<A, unknown, RD, RE>) =>
  socket.getAttachment(Held(note));

/**
 * Writes the note under the app's schema, keeping the rest of the state.
 *
 * @internal
 */
export const writeNote = <A, RD, RE>(
  socket: AttachedSocket,
  note: Schema.Codec<A, unknown, RD, RE>,
  state: Omit<typeof State.Type, "note">,
  value: A,
): Effect.Effect<void, Cloudflare.WebSocketAttachmentError, RE> =>
  socket.setAttachment(Held(note), { ...state, note: value });
