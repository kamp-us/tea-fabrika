/**
 * A permission class, and its check, its guard and its provide.
 *
 * **Details**
 *
 * `class MayEdit extends Permission<MayEdit>()("library/MayEdit", { model, on: "book", permission: "edit" }) {}` makes a class that is the key of a slot in an
 * Effect's needs, and the value in that slot is a proof. `check` gives a proof or fails `Denied`. `guard` checks, then provides the proof under the class, which
 * takes the class out of the step's needs; the step runs after the guard's span ends. `provide` takes a proof a check of this class made, and dies on any other
 * value, so an app can check, record the decision, then run the step. `checkIn` makes the same decision over a supplied read.
 * All checks accept contextual relationships for that call alone.
 */
import { Context, Effect, Result } from "effect";

import { Denied, type PermissionsUnavailable } from "./Errors.ts";
import { type Literal, recall } from "./internal/declare.ts";
import { holds, Relationships } from "./internal/walk.ts";
import type { Model, Types } from "./Model.ts";
import { mint, type Proof, sealed } from "./Proof.ts";
import * as Reference from "./Reference.ts";
import { type Relationship, RelationshipStore } from "./Store.ts";

interface Options<T extends Types> {
  readonly contextual: ReadonlyArray<Relationship<T>>;
}

/**
 * A permission class: the key of a proof in an Effect's needs, with the check that makes the proof, the guard that runs a step behind it, and `provide`.
 *
 * @category permissions
 */
export interface Permission<
  Self,
  Id extends string,
  S extends string,
  On extends string,
  T extends Types = Types,
  P extends string = string,
> extends Context.Service<Self, Proof<Self>> {
  readonly key: Id;
  new (
    _: never,
  ): Context.ServiceClass.Shape<Id, Proof<Self>> & { readonly [declaration]?: [T, On, P] };
  /** Checks that `subject` holds the permission on `object`: a proof, or `Denied`. Its span is `permissions.check`. */
  readonly check: (
    subject: Reference.Reference<S>,
    object: Reference.Reference<On>,
    options?: Options<T>,
  ) => Effect.Effect<Proof<Self>, Denied | PermissionsUnavailable, RelationshipStore>;
  /** Checks a trusted snapshot synchronously. It reads no store and creates no span. */
  readonly checkIn: (
    kept: Relationships,
    subject: Reference.Reference<S>,
    object: Reference.Reference<On>,
    options?: Options<T>,
  ) => Result.Result<Proof<Self>, Denied>;
  /** Checks, then runs `step` with the proof: a denied or unavailable check never runs it. Its span is `permissions.guard`, and the step runs after it ends. */
  readonly guard: (
    subject: Reference.Reference<S>,
    object: Reference.Reference<On>,
    options?: Options<T>,
  ) => <A, E, R>(
    step: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | Denied | PermissionsUnavailable, Exclude<R, Self> | RelationshipStore>;
  /** Runs `step` with a proof a check of this class made. Any other value is a defect, and the step never runs. */
  readonly provide: (
    proof: Proof<Self>,
  ) => <A, E, R>(step: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, Self>>;
}

// Only the permission class carries this type. Neither proof fields nor Effect service keys change.
declare const declaration: unique symbol;
export type Declaration<P> = typeof declaration extends keyof P
  ? NonNullable<P[typeof declaration]>
  : never;

/** A class's id as `Permission` takes it: one literal word, once the class names itself as `Self`. */
type Key<Self, Id extends string> = [Self] extends [never]
  ? "give Permission its own class: Permission<Self>()"
  : Literal<Id>;

/** The ids classes have taken. A class's id is its slot's run-time identity, so two classes with one id would share one slot. */
const taken = new Set<string>();

/**
 * Makes a permission class. Give it its own class as `Self`: `Permission<Self>()`.
 *
 * **Details**
 *
 * A value past the types throws here, when the class is made: a `model` no `Model.make` made, an `on` that is no declared type, a permission none of `on`'s,
 * and an id another permission class already took.
 *
 * @category constructors
 */
export const Permission =
  <Self = never>() =>
  <
    const Id extends string,
    T extends Types,
    const On extends keyof T & string,
    const P extends T[On]["permissions"],
  >(
    id: Key<Self, Id>,
    config: { readonly model: Model<T>; readonly on: Literal<On>; readonly permission: Literal<P> },
  ): Permission<Self, Key<Self, Id>, keyof T & string, On, T, P> => {
    const { model, on, permission } = config;
    const declared = recall(model);

    if (declared === undefined) {
      throw new Error(`permission ${id}: the model is no model Model.make made`);
    }

    const data = declared.get(on);

    if (data === undefined) {
      throw new Error(`permission ${id}: ${on} is no declared type of model ${model.name}`);
    }

    if (!data.permissions.has(permission)) {
      throw new Error(`permission ${id}: ${permission} is no permission of ${on}`);
    }

    if (taken.has(id)) {
      throw new Error(`permission ${id}: another permission class already has this id`);
    }

    taken.add(id);

    const types = [...declared.keys()];
    const Class = Context.Service<Self, Proof<Self>>()(id);

    const prepare = (subject: string, object: string, options?: Options<T>) => {
      for (const [text, allowed] of [
        [subject, types],
        [object, [on]],
      ] as const) {
        if (!Reference.isReference(text, allowed)) {
          throw new Error(Reference.refusal(model.name, text));
        }
      }

      const facts = options?.contextual;
      return facts?.length
        ? Relationships.make(model.name, declared, facts, "contextual")
        : undefined;
    };

    const decide = (
      kept: Relationships,
      subject: string,
      object: string,
      contextual?: Relationships,
    ) => {
      const fields = { subject, permission, object };
      return holds(declared, kept, subject, on, permission, object, contextual)
        ? Result.succeed(mint<Self>(Class, model, fields))
        : Result.fail(new Denied(fields));
    };

    const checkIn = (kept: Relationships, subject: string, object: string, options?: Options<T>) =>
      decide(kept, subject, object, prepare(subject, object, options));

    // Validate before reading the store. Only check and guard create spans.
    const body = Effect.fnUntraced(function* (
      subject: string,
      object: string,
      options?: Options<T>,
    ): Effect.fn.Return<Proof<Self>, Denied | PermissionsUnavailable, RelationshipStore> {
      yield* Effect.annotateCurrentSpan({
        "kalfa.permissions.permission": permission,
        "kalfa.permissions.object": object,
        "kalfa.permissions.subject": subject,
        "kalfa.permissions.id": id,
      });

      const contextual = prepare(subject, object, options);
      const store = yield* RelationshipStore;
      const kept = yield* store.read;
      return yield* Effect.fromResult(decide(kept, subject, object, contextual));
    });

    const check = Effect.fn("permissions.check")(body);
    // The guard's own span covers its check and nothing else: the step runs after it ends.
    const proving = Effect.fn("permissions.guard")(body);

    const guard =
      (subject: string, object: string, options?: Options<T>) =>
      <A, E, R>(step: Effect.Effect<A, E, R>) =>
        Effect.flatMap(proving(subject, object, options), (proof) =>
          Effect.provideService(step, Class, proof),
        );

    const provide =
      (proof: Proof<Self>) =>
      <A, E, R>(step: Effect.Effect<A, E, R>) =>
        Effect.suspend(() =>
          sealed(proof) === Class
            ? Effect.provideService(step, Class, proof)
            : Effect.die(new Error(`${id} was handed a proof no check of it made`)),
        );

    return Object.assign(Class, { check, checkIn, guard, provide });
  };
