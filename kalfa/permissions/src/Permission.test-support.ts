// Permission keys for generated checks and a second, independent walk over the facts.
import type { Effect, Result } from "effect";

import {
  type Denied,
  Permission,
  type PermissionsUnavailable,
  type RelationshipStore,
} from "./index.ts";
import type { Declaration, Loose } from "./Model.test-support.ts";
import { typeName } from "./Reference.test-support.ts";
import type { Fact } from "./Store.test-support.ts";

/** What a passed check gives back that a law reads: the three public fields of a proof. */
export interface Seal {
  readonly subject: string;
  readonly permission: string;
  readonly object: string;
}

/**
 * A permission class made from drawn data, typed as loosely as a value past the types is: the class itself is the proof's key, so it is an Effect of the
 * proof, and `provide` takes any value, since a forged proof is what some laws hand it.
 */
interface Klass extends Effect.Effect<Seal> {
  readonly key: string;
  readonly check: (
    subject: string,
    object: string,
    options?: { readonly contextual: ReadonlyArray<Fact> },
  ) => Effect.Effect<Seal, Denied | PermissionsUnavailable, RelationshipStore>;
  readonly checkIn: (
    kept: Effect.Success<RelationshipStore["Service"]["read"]>,
    subject: string,
    object: string,
    options?: { readonly contextual: ReadonlyArray<Fact> },
  ) => Result.Result<Seal, Denied>;
  readonly guard: (
    subject: string,
    object: string,
    options?: { readonly contextual: ReadonlyArray<Fact> },
  ) => <A, E, R>(
    self: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | Denied | PermissionsUnavailable, R | RelationshipStore>;
  readonly provide: (
    proof: Seal,
  ) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

let classCount = 0;

/** A permission class's id that no other class of the process has. A class's id is its slot, and two classes with one id would share it. */
const freshId = (): string => `kalfa-test/Made${classCount++}`;

/** A permission class made from drawn data, through the loose door: `on` and `permission` are plain texts, as the types would refuse them. */
export const classFor = (
  model: Loose,
  on: string,
  permission: string,
  id: string = freshId(),
): Klass => Reflect.apply(Permission(), undefined, [id, { model, on, permission }]);

/** A permission class made from a config that the types refuse, so the check at class creation is the only thing that can say no. */
export const classWith = (id: string, config: object): object =>
  Reflect.apply(Permission(), undefined, [id, config]);

/**
 * Whether `subject` holds `permission` on `object`, by a plain fixpoint: the relations the facts say the subject holds on the object, then each permission
 * of the object's type whose union names one that is held, until none is added. It is a second walk over the same data, and it shares no code with the
 * package.
 */
export const oracle = (
  types: ReadonlyArray<Declaration>,
  facts: ReadonlyArray<Fact>,
  probe: { readonly subject: string; readonly permission: string; readonly object: string },
): boolean => {
  const type = types.find((each) => each.name === typeName(probe.object));
  // A kept fact counts only when the model reading it lets the relation be held by a subject of that type.
  const lists = (relation: string) =>
    type?.relations.some(
      (each) => each.name === relation && each.subjects.includes(typeName(probe.subject)),
    ) === true;

  const held = new Set(
    facts
      .filter(
        (fact) =>
          fact.subject === probe.subject && fact.object === probe.object && lists(fact.relation),
      )
      .map((fact) => fact.relation),
  );

  let grew = true;

  while (grew) {
    grew = false;

    for (const rule of type?.permissions ?? []) {
      if (!held.has(rule.name) && rule.names.some((name) => held.has(name))) {
        held.add(rule.name);
        grew = true;
      }
    }
  }

  return held.has(probe.permission);
};
