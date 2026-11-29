/**
 * A proof: what a passed check gives back, sealed, so a step cannot run without one.
 *
 * **Details**
 *
 * Only `mint` makes a proof, and it keeps the proof with the key of the class that checked it in a table nothing outside this module reads. A
 * value that only looks like a proof, a copy of one or the proof of another class is none. Its type carries the id of the class that made it, and the id is invariant, so a proof of
 * another class does not fit a class's slot, even when that class names the first as its `Self`, and no widening of a proof to a plain `string` id makes it fit. The id has no default, so a proof type is written with both its class and its id. An `any` for the id counts as a cast and turns the check off. The three fields are public and plain, and the
 * proof is frozen: `object` stays a plain field for good, since another package reads it by that name.
 */

/** The brand of a proof. It is not exported, so no literal can be typed as one. */
declare const ProofTypeId: unique symbol;

/**
 * What a passed check of the permission class `P` gives back, made by the class whose id is `Id`: who was checked, the permission and the object.
 *
 * @category models
 */
export interface Proof<out P, Id extends string> {
  // `Id` is invariant: a proof widened to `Proof<P, string>` would otherwise fit a class's slot, since a service key is read-only in its shape.
  readonly [ProofTypeId]: {
    readonly class: (_: never) => P;
    readonly id: (_: Id) => Id;
  };
  readonly subject: string;
  readonly permission: string;
  readonly object: string;
}

interface Fields {
  readonly subject: string;
  readonly permission: string;
  readonly object: string;
}

const kept = new WeakMap<object, string>();

/**
 * Makes the proof of the class with this key: frozen, and kept with the key.
 *
 * @internal
 */
export function mint<P, Id extends string>(key: string, fields: Fields): Proof<P, Id>;
export function mint(key: string, fields: Fields): Fields {
  const proof = Object.freeze({ subject: fields.subject, permission: fields.permission, object: fields.object });

  kept.set(proof, key);

  return proof;
}

/**
 * The key of the class that made this value as a proof, or undefined for a value `mint` never made.
 *
 * @internal
 */
export const sealed = (value: object): string | undefined => kept.get(value);
