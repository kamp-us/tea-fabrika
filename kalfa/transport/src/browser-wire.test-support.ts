// The words V1 (ticket 2069) and the page it loads in Chromium say to each other: the test app's challenge, proof, answer and value, and
// what the page reports back. It is a file of its own, holding nothing but schemas, so the page's bundle takes no test tool with it.
import { Schema } from "effect";

/** The test app's challenge: a nonce. */
export const Challenge = Schema.Struct({ nonce: Schema.String });

/** The test app's proof: the nonce, signed by its own rule. */
export const Proof = Schema.Struct({ signature: Schema.String });

/** The test app's answer: the name the gateway gives the client. */
export const Answer = Schema.Struct({ name: Schema.String });

/** A value the page sends, which the gateway echoes. */
export const Value = Schema.Struct({ text: Schema.String });

/** The proof the page makes for a nonce. */
export const signed = (nonce: string): typeof Proof.Type => ({ signature: `signed:${nonce}` });

/** How the page's chain stood when the page reported: still running, or failed with a tag and, for a stall, what it waited for. */
const Ended = Schema.Union([
  Schema.Literal("running"),
  Schema.Struct({ tag: Schema.String, waiting: Schema.optionalKey(Schema.String) }),
]);

/** What the page reports for one case: the app's answer, the values its chain read back, and how its chain stood. */
export const PageReport = Schema.Struct({
  answer: Answer,
  read: Schema.Array(Schema.String),
  ended: Ended,
});
