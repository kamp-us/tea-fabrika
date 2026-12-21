/**
 * The port a check reads relationships through, and the shape of one relationship.
 *
 * **Details**
 *
 * A store gives every kept relationship at once, indexed for the walk. The store checks changes against that same index as it keeps them.
 */
import { Context, type Effect } from "effect";

import type { Denied, NotFirst, PermissionsRefused, PermissionsUnavailable } from "./Errors.ts";
import type { Fact, Relationships } from "./internal/walk.ts";
import type { Types } from "./Model.ts";
import type { Proof } from "./Proof.ts";
import type { Reference } from "./Reference.ts";
import type { Holds, Relation } from "./Relation.ts";

/** The subject types of a relation. */
type Subjects<X> = X extends Relation<infer S, Holds, string> ? S : never;

/**
 * A subject holds a relation on an object. The store can keep the fact or the app can supply it for one check.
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
  {
    readonly read: Effect.Effect<Relationships, PermissionsUnavailable>;
    readonly change: <P>(
      proof: Proof<P>,
      change: { readonly _tag: "Write" | "Delete"; readonly fact: Fact },
    ) => Effect.Effect<void, Denied | PermissionsRefused | PermissionsUnavailable>;
    readonly first: (
      fact: Fact,
    ) => Effect.Effect<void, NotFirst | PermissionsRefused | PermissionsUnavailable>;
  }
>()("@kalfa/permissions/RelationshipStore") {}
