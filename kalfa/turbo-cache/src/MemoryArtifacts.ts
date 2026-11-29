/**
 * The memory store, the `@kalfa/turbo-cache/memory` entry point: artifacts kept in the process, for laws and local tries.
 *
 * **Details**
 *
 * It keeps a copy of each artifact's bytes, so a caller that changes what it put or what it got changes nothing kept. Each build of the layer starts
 * empty. It never fails.
 */
import { Effect, Layer, Option, Ref } from "effect";
import type * as Digest from "effect/crypto/Digest";
import { Artifacts } from "./Artifacts.ts";
import type { Artifact, Key } from "./Artifacts.ts";

const at = (key: Key) => `${key.team}/${key.hash}`;

const copy = (artifact: Artifact): Artifact => ({ bytes: artifact.bytes.slice(), meta: { ...artifact.meta } });

/**
 * A fresh, empty memory store.
 *
 * @category layers
 */
export const layer: Layer.Layer<Artifacts> = Layer.effect(
  Artifacts,
  Effect.gen(function* () {
    const kept = yield* Ref.make(new Map<string, Artifact>());

    return Artifacts.of({
      put: (key, artifact) => Ref.update(kept, (all) => new Map(all).set(at(key), copy(artifact))),
      get: (key) => Effect.map(Ref.get(kept), (all) => Option.map(Option.fromUndefinedOr(all.get(at(key))), copy)),
      head: (key) =>
        Effect.map(Ref.get(kept), (all) =>
          Option.map(Option.fromUndefinedOr(all.get(at(key))), (one) => ({ ...one.meta })),
        ),
    });
  }),
);

/**
 * What a law provides besides the store to run `serve`: the store and a digest.
 *
 * @category models
 */
export type Requires = Artifacts | Digest.Digest;
