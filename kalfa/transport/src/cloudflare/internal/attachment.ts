/**
 * @internal
 *
 * Kalfa's one wrapper of a held socket: the platform's four raw calls as Effects, and every attachment failure as kalfa's own error.
 *
 * **Details**
 *
 * It runs in both worlds: over the platform's own socket in a Durable Object, and over the stand-in's plain object in a test. A read
 * and a write each touch the socket when their Effect runs, never when it is made.
 */
import { Effect, Schema } from "effect";
import type { HeldSocket } from "../Hibernation.ts";

/**
 * An attachment call that failed, and the step that refused it: `encode` (the write schema refused the value), `write` (the platform
 * refused the encoded value: it cannot be cloned or is too big), `missing` (nothing is held), `decode` (the read schema refused what is
 * held), or `read` (the platform could not read it).
 *
 * @internal
 */
export class AttachmentError extends Schema.TaggedError<AttachmentError, { readonly brand: unique symbol }>()(
  "AttachmentError",
  {
    reason: Schema.Literals(["encode", "decode", "missing", "read", "write"]),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

/**
 * A held socket's four calls as Effects.
 *
 * @internal
 */
export interface Attached {
  /** Sends a frame. The platform throws once the server sent its Close frame: that is a defect, never a failure. */
  readonly send: (data: string | Uint8Array) => Effect.Effect<void>;
  /** Closes the socket with a code and a reason. */
  readonly close: (code: number, reason: string) => Effect.Effect<void>;
  /** Reads the attachment through a schema. */
  readonly getAttachment: <S extends Schema.Top>(
    schema: S,
  ) => Effect.Effect<S["Type"], AttachmentError, S["DecodingServices"]>;
  /** Writes the attachment through a schema; a refused write keeps the value before. */
  readonly setAttachment: <S extends Schema.Top>(
    schema: S,
    value: S["Type"],
  ) => Effect.Effect<void, AttachmentError, S["EncodingServices"]>;
}

const refused =
  (reason: AttachmentError["reason"]) =>
  (cause: unknown): AttachmentError =>
    new AttachmentError({ reason, cause });

/**
 * Wraps a held socket's four raw calls.
 *
 * @internal
 */
export const attach = (socket: HeldSocket): Attached => ({
  send: (data) =>
    Effect.sync(() => {
      socket.send(data);
    }),
  close: (code, reason) =>
    Effect.sync(() => {
      socket.close(code, reason);
    }),
  getAttachment: (schema) =>
    Effect.try({ try: (): unknown => socket.deserializeAttachment(), catch: refused("read") }).pipe(
      Effect.flatMap((held) =>
        held === null || held === undefined
          ? Effect.fail(new AttachmentError({ reason: "missing" }))
          : Schema.decodeUnknownEffect(schema)(held).pipe(Effect.mapError(refused("decode"))),
      ),
    ),
  setAttachment: (schema, value) =>
    Schema.encodeEffect(schema)(value).pipe(
      Effect.mapError(refused("encode")),
      Effect.flatMap((encoded) =>
        Effect.try({
          try: () => {
            socket.serializeAttachment(encoded);
          },
          catch: refused("write"),
        }),
      ),
    ),
});
