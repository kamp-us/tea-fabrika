/**
 * The root entry point of `@kalfa/permissions`: declare a model of what a subject may do on an object.
 *
 * **Details**
 *
 * A model declares types, their relations and the permissions built from them. A permission class checks one permission of one type: `check` gives a proof
 * or fails `Denied`, and `guard` makes a step run only with that proof. The relationships are read through `RelationshipStore`, and
 * `@kalfa/permissions/memory` gives one in memory.
 */
/**
 * A model of types, their relations and the permissions built from them.
 *
 * @category models
 */
export * as Model from "./Model.ts";

/**
 * The relations a type holds, each with the types of subject that may hold it.
 *
 * @category models
 */
export * as Relation from "./Relation.ts";

export {
  /** @category permissions */
  Permission,
} from "./Permission.ts";

export type {
  /** @category permissions */
  Proof,
} from "./Proof.ts";

export type {
  /** @category models */
  Reference,
} from "./Reference.ts";

export {
  /** @category errors */
  Denied,
  /** @category errors */
  PermissionsUnavailable,
} from "./Errors.ts";

export {
  /** @category services */
  type Relationship,
  /** @category services */
  RelationshipStore,
} from "./Store.ts";
