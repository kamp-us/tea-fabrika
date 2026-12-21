/**
 * A model: the one declared set of types, their relations, and the permissions built from them.
 *
 * **Details**
 *
 * A model is plain data and its types. Each `.type` makes a new model and leaves the one it was called on as it was. The types refuse every
 * mistake a written declaration can hold. A value that got past them with a cast throws where it is declared, with a message that names the
 * model and the place.
 */
import {
  type Declared,
  declareType,
  type Literal,
  remember,
  type Expression,
  type Rules as RuleHelper,
} from "./internal/declare.ts";
import type { Holds, Relation } from "./Relation.ts";

/**
 * A rule's builders. Names are local. Links maps each relation to the names shared by all its subject types.
 *
 * @category models
 */
export type Rules<Names extends string, Links extends object = Nothing> = RuleHelper<Names, Links>;

/**
 * What a model has declared so far: each type's relations, by name, and the names of its permissions.
 *
 * @category models
 */
export type Types = {
  readonly [type: string]: { readonly relations: object; readonly permissions: string };
};

/** A model with nothing declared, and a type with no relations. */
type Nothing = Record<never, never>;

// Indexing by a union of subject types gives a union of records. Only names on every type survive keyof.
type Names<T extends Types> = {
  [K in keyof T]: Record<keyof T[K]["relations"] | T[K]["permissions"], true>;
};

type Links<T extends Types, R> = {
  [L in keyof R]: R[L] extends Relation<infer S, Holds, string>
    ? keyof Names<T>[S & keyof T] & string
    : never;
};

type Body<
  T extends Types,
  N extends string,
  R extends object,
  P extends string,
  Local extends string = (keyof R & string) | P,
  Linked extends object = Links<T & Record<N, { relations: R; permissions: P }>, R>,
> = (r: Rules<Local, Linked>) => Expression<Local, Linked>;

/** A type, relation or permission name: a literal that is not empty and holds no `#`, `:` or space. */
type Name<N extends string> = [Literal<N>] extends [never]
  ? never
  : N extends "" | `${string}${"#" | ":" | " "}${string}`
    ? never
    : N;

/**
 * A model with the types declared so far.
 *
 * @category models
 */
export interface Model<T extends Types> {
  readonly name: string;
  /**
   * Declares one type, with its relations and the permissions built from them, and gives the model with it added. A relation's subjects are
   * types declared before it or this one, its `change` is a permission of this type, and an arrow names a relation here and a relation
   * or permission on every type that may hold it.
   */
  readonly type: <
    const N extends string,
    const R extends { readonly [relation: string]: Relation<(keyof T & string) | N, Holds, P> } =
      Nothing,
    const P extends string = never,
  >(
    name: [N] extends [keyof T] ? never : [Extract<P, keyof R>] extends [never] ? Name<N> : never,
    shape: {
      readonly relations?: R;
      readonly permissions?: { readonly [K in P]: NoInfer<Body<T, N, R, P>> };
    },
  ) => Model<T & { readonly [K in N]: { readonly relations: R; readonly permissions: P } }>;
}

const from = <T extends Types>(name: string, declared: Declared): Model<T> => {
  const model: Model<T> = {
    name,
    type: (type, shape) =>
      from(name, declareType(name, declared, type, shape.relations ?? {}, shape.permissions)),
  };

  remember(model, declared);

  return model;
};

/**
 * Starts a model with the given name and nothing declared.
 *
 * @category constructors
 */
export const make = (name: string): Model<Nothing> => from(name, new Map());
