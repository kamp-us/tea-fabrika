import { Effect } from "effect";
import * as Digest from "effect/crypto/Digest";

import { HarnessFailed, type Open } from "../values.ts";

/** The text goes to the harness alone. Whatever is saved about it is its SHA-256, so a reopening can tell another text from the same one. */
export const snapshot = Effect.fnUntraced(function* (systemPrompt: Open["systemPrompt"]) {
  if (systemPrompt === undefined) return {};
  // Nobody means to tell a session nothing, and the hash would hide that the text was lost.
  if (systemPrompt === "") return yield* new HarnessFailed({ operation: "start" });
  const digest = yield* Digest.Digest;
  const bytes = new TextEncoder().encode(systemPrompt);
  return { systemPrompt, systemPromptHash: yield* digest.digestHex(Digest.sha256, bytes) };
}, Effect.provide(Digest.layerWebCrypto));

export type Snapshot = {
  readonly systemPrompt?: string;
  readonly systemPromptHash?: string;
};
