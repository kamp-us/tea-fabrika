/**
 * The memory store, the `@kalfa/permissions/memory` entry point: a relationship store over the relationships it is handed, kept in the process.
 *
 * **Details**
 *
 * It imports no kalfa package. `layer` checks its seed when it is called and throws there, so a bad seed never loads, as a bad model never loads. It
 * refuses what a real store's admission would refuse (decision 0078): a relation the object's type does not declare, a subject of a type the relation does
 * not list, a malformed reference, and two holders of a one-relation on one object. The same fact twice is kept once. Its reads never fail.
 */
import { Effect, Layer } from "effect";

import { recall } from "./internal/declare.ts";
import { Relationships } from "./internal/walk.ts";
import type { Model, Types } from "./Model.ts";
import { type Relationship, RelationshipStore } from "./Store.ts";

/**
 * A store over the relationships it is handed. Throws, with a message that names the fact, on a seed no real store could hold.
 *
 * @category layers
 */
export const layer = <T extends Types>(
  model: Model<T>,
  relationships: ReadonlyArray<Relationship<T>>,
): Layer.Layer<RelationshipStore> => {
  const declared = recall(model);

  if (declared === undefined) {
    throw new Error("memory store: the model is no model Model.make made");
  }

  const kept = Relationships.make(model.name, declared, relationships);

  return Layer.succeed(RelationshipStore, RelationshipStore.of({ read: Effect.succeed(kept) }));
};
