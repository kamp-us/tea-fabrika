/**
 * A permission class, and its check, its guard and its provide.
 *
 * **Details**
 *
 * `class MayEdit extends Permission<MayEdit>()("library/MayEdit", { model, on: "book", permission: "edit" }) {}` makes a class that is the key of a slot in an
 * Effect's needs. `check` gives a proof or fails `Denied`. `guard` checks and provides the proof under the class's own key, which removes the class from the
 * step's needs, and runs the step outside the check's span. `provide` takes a proof a check of the class made, and refuses any other value.
 */
import { Context, Effect } from "effect";
import { Denied } from "./Errors.ts";
import type { PermissionsUnavailable } from "./Errors.ts";
import { type Literal, recall } from "./internal/declare.ts";
import { holds } from "./internal/walk.ts";
import type { Model, Types } from "./Model.ts";
import { mint, type Proof, sealed } from "./Proof.ts";
import * as Reference from "./Reference.ts";
import { RelationshipStore } from "./Store.ts";

/** The ids classes have taken: a class's id is its slot's run-time identity, so two classes with one id would share one slot. */
const taken = new Set<string>();

/**
 * Makes a permission class. Give it its own class as `Self`: `Permission<Self>()`.
 *
 * @category constructors
 */
export const Permission =
  <Self = never>() =>
  <const Id extends string, T extends Types, const On extends keyof T & string, const P extends T[On]["permissions"]>(
    id: [Self] extends [never] ? "give Permission its own class: Permission<Self>()" : Literal<Id>,
    config: { readonly model: Model<T>; readonly on: Literal<On>; readonly permission: Literal<P> },
  ) => {
    const { model, on, permission } = config;
    const declared = recall(model);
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

    const body = Effect.fnUntraced(function* (
      subject: string,
      object: string,
    ): Effect.fn.Return<Proof<Self, Id>, Denied | PermissionsUnavailable, RelationshipStore> {
      Reference.check(model.name, subject, types);
      Reference.check(model.name, object, [on]);

      const store = yield* RelationshipStore;
      const relationships = yield* store.read;

      if (!holds(declared, relationships, subject, on, permission, object)) {
        return yield* new Denied({ subject, permission, object });
      }

      return mint<Self, Id>(id, { subject, permission, object });
    });

    const attributes = (subject: string, object: string) =>
      Effect.annotateCurrentSpan({
        "kalfa.permissions.permission": permission,
        "kalfa.permissions.object": object,
        "kalfa.permissions.subject": subject,
        "kalfa.permissions.id": id,
      });

    const Service = Context.Service<Self, Proof<Self, Id>>()(id);

    const check = Effect.fn("permissions.check")(function* (
      subject: Reference.Reference<keyof T & string>,
      object: Reference.Reference<On>,
    ): Effect.fn.Return<Proof<Self, Id>, Denied | PermissionsUnavailable, RelationshipStore> {
      yield* attributes(subject, object);

      return yield* body(subject, object);
    });

    // The guard's own span covers its check and nothing else: the step runs after it ends.
    const proving = Effect.fn("permissions.guard")(function* (subject: string, object: string) {
      yield* attributes(subject, object);

      return yield* body(subject, object);
    });

    const guard =
      (subject: Reference.Reference<keyof T & string>, object: Reference.Reference<On>) =>
      <A, E, R>(
        self: Effect.Effect<A, E, R>,
      ): Effect.Effect<A, E | Denied | PermissionsUnavailable, Exclude<R, Self> | RelationshipStore> =>
        Effect.flatMap(proving(subject, object), (proof) => Effect.provideService(self, Service, proof));

    const provide =
      (proof: Proof<Self, Id>) =>
      <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, Exclude<R, Self>> =>
        Effect.suspend(() => {
          if (sealed(proof) !== id) {
            throw new Error(`${id} was handed a proof no check of it made`);
          }

          return Effect.provideService(self, Service, proof);
        });

    return Object.assign(Service, { check, guard, provide });
  };
