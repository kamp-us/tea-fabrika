import { Effect, Predicate, Schema } from "effect";
import * as Digest from "effect/crypto/Digest";

import { HarnessFailed, type Open } from "../values.ts";

const wire = Schema.fromJsonString(Schema.Json, {
  replacer: (_key, value: Schema.Json) =>
    Predicate.isObject(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value,
});

const failed = () => new HarnessFailed({ operation: "start" });

/** Compare the very same server values we send. Object keys have no order, arrays do. */
export const snapshot = Effect.fnUntraced(function* (servers: Open["servers"]) {
  const mcpServers = yield* Effect.try({
    try: () => {
      // Cloning strips class prototypes, including any custom JSON representation.
      Schema.decodeUnknownSync(Schema.Json)(servers);
      return structuredClone([...servers]);
    },
    catch: failed,
  });
  const text = yield* Schema.encodeUnknownEffect(wire)(mcpServers).pipe(Effect.mapError(failed));
  const digest = yield* Digest.Digest;
  const serversHash = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(text));
  return { mcpServers, serversHash };
}, Effect.provide(Digest.layerWebCrypto));

export type Snapshot = Effect.Success<ReturnType<typeof snapshot>>;
