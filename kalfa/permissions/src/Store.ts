/**
 * The port a check reads relationships through, and the shape of one relationship.
 *
 * **Details**
 *
 * A store gives every kept relationship at once, indexed for the walk. Reading them is the one thing that can fail, with the Ledger's own failures.
 */
import { Context, type Effect } from "effect";

import type { PermissionsUnavailable } from "./Errors.ts";
import type { Relationships } from "./internal/walk.ts";
import type { Types } from "./Model.ts";
import type { Reference } from "./Reference.ts";
import type { Holds, Relation } from "./Relation.ts";

/** The subject types of a relation. */
type Subjects<X> = X extends Relation<infer S, Holds, string> ? S : never;

/**
 * One kept relationship of a model: a subject holds a relation on an object.
 *
 * @category models
 */
export type Relationship<T extends Types> = {
  [O in keyof T & string]: {
    [R in keyof T[O]["relations"] & string]: {
      readonly subject: Reference<Subjects<T[O]["relations"][R]>>;
      readonly relation: R;
      readonly object: Reference<O>;
    };
  }[keyof T[O]["relations"] & string];
}[keyof T & string];

/**
 * Where a check reads the relationships from.
 *
 * @category services
 */
export class RelationshipStore extends Context.Service<
  RelationshipStore,
  { readonly read: Effect.Effect<Relationships, PermissionsUnavailable> }
>()("@kalfa/permissions/RelationshipStore") {}
