import { Cause, Context, Effect, Schema } from "effect";

/** A saved value that does not fit the program now, by the defect its read died with, and the one error that a report says in its place. */
const unread = new WeakMap<object, { readonly what: string; told?: Error }>();

/** Reads a saved value. One that no longer fits is a defect with the schema's own error, and `what` it was is kept for the report. */
export const readSaved = <A>(
  codec: Schema.Codec<A, unknown>,
  value: unknown,
  what: string,
): Effect.Effect<A> =>
  Schema.decodeUnknownEffect(codec)(value).pipe(
    Effect.orDie,
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        for (const reason of cause.reasons)
          if (Cause.isDieReason(reason) && typeof reason.defect === "object" && reason.defect)
            unread.set(reason.defect, { what });
      }),
    ),
  );

/**
 * What a reporter hears of an end of `process`. The schema's own error holds the saved value, so the report says whose value it was and what it
 * was, and never the value. The same defect gives the same error each time, which a reporter hears once.
 */
export const reportable = (process: string, cause: Cause.Cause<unknown>): Cause.Cause<unknown> =>
  Cause.fromReasons(
    cause.reasons.map((reason) => {
      if (!Cause.isDieReason(reason)) return reason;
      const { defect } = reason;
      const known = typeof defect === "object" && defect ? unread.get(defect) : undefined;
      if (!known) return reason;
      known.told ??= new Error(
        `process ${process} cannot go on: ${known.what} does not fit its program. It is kept as it was saved.`,
      );
      return Cause.makeDieReason(known.told).annotate(Context.makeUnsafe(reason.annotations));
    }),
  );
