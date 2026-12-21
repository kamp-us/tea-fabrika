/**
 * A proof: what a passed check gives back, sealed, so a step cannot run without one.
 *
 * **Details**
 *
 * Only `mint` makes a proof, and it keeps each proof with the permission class that made it, in a table nothing outside this module reads. A value that
 * only looks like a proof, a copy of one or the proof of another class is none. The type is invariant in its class, so a proof of one class fits no other
 * class's slot. The three fields are public and plain, and the proof is frozen: `object` stays a plain field for good, since other packages read it by that
 * name (decision 1796). A proof is no Schema: it is never decoded, sent or kept.
 */

/** The brand of a proof. It is not exported, so no literal can be typed as one. */
declare const ProofTypeId: unique symbol;

/**
 * What a passed check of the permission class `P` gives back: who was checked, the permission and the object.
 *
 * @category models
 */
export interface Proof<in out P> {
  readonly [ProofTypeId]: (_: P) => P;
  readonly subject: string;
  readonly permission: string;
  readonly object: string;
}

/** The three fields of a proof, as a check knows them. */
interface Fields {
  readonly subject: string;
  readonly permission: string;
  readonly object: string;
}

/** Each proof `mint` made, with the class that made it. */
const minted = new WeakMap<object, { readonly seal: object; readonly model: object }>();

/** Makes the proof of `seal`, the class whose check passed: frozen, and kept with that class. */
export function mint<P>(seal: object, model: object, fields: Fields): Proof<P>;
export function mint(seal: object, model: object, fields: Fields): Fields {
  const proof = Object.freeze({
    subject: fields.subject,
    permission: fields.permission,
    object: fields.object,
  });

  minted.set(proof, { seal, model });

  return proof;
}

/** The class that made this value as a proof, or undefined for a value `mint` never made. */
export const sealed = (value: object): object | undefined => minted.get(value)?.seal;

/** The exact model the check used. Copies and literals have no entry. */
export const checkedModel = (value: object): object | undefined => minted.get(value)?.model;
