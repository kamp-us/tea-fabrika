/**
 * The memory store, the `@kalfa/permissions/memory` entry point: a store that keeps the relationships it is given in the process.
 *
 * **Details**
 *
 * It imports no kalfa package. It refuses, as it is built, every fact a real store could never hold: a relation the object's type does not declare, a
 * subject of a type the relation does not list, a malformed reference, and two holders of a one-relation on one object. The same fact twice is kept once.
 */
import { Effect, Layer } from "effect";
import { recall } from "./internal/declare.ts";
import { Relationships } from "./internal/walk.ts";
import type { Model, Types } from "./Model.ts";
import { type Relationship, RelationshipStore } from "./Store.ts";

/**
 * A store over the relationships it is given, read afresh each time the layer is built.
 *
 * @category layers
 */
export const layer = <T extends Types>(
  model: Model<T>,
  relationships: ReadonlyArray<Relationship<T>>,
): Layer.Layer<RelationshipStore> =>
  Layer.effect(
    RelationshipStore,
    Effect.sync(() => {
      const kept = Relationships.make(model.name, recall(model), relationships);

      return RelationshipStore.of({ read: Effect.succeed(kept) });
    }),
  );
