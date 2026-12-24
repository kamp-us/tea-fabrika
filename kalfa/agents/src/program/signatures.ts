import type { KeyId, Signed, Signer } from "@kalfa/identity";
import { Effect, Schema } from "effect";

/** The person's computer sent no signature for this change. */
export class NotSigned extends Schema.TaggedError<NotSigned>()("NotSigned", {}) {}

/**
 * A signer for a project that holds no key of the person: it only gives back the signatures that `key` made elsewhere,
 * each for its exact change. Send `joined` and `left` of an agent together, or one that cannot start keeps its name.
 */
export const signatures = (
  key: KeyId,
  given: readonly Signed.Signed[],
): Signer<NotSigned, never> => ({
  key,
  sign: (bytes) =>
    Effect.suspend(() => {
      const body = new TextDecoder().decode(bytes);
      const found = given.find((signed) => signed.key === key && signed.body === body);
      return found ? Effect.succeed(found.signature) : new NotSigned();
    }),
});
