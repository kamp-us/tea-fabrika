/** Change a relationship with the proof its declaration requires, or give a one-relation its first holder. */
import { Effect } from "effect";

import type { Denied, NotFirst, PermissionsRefused, PermissionsUnavailable } from "./Errors.ts";
import type { Literal } from "./internal/declare.ts";
import type { Fact } from "./internal/walk.ts";
import type { Model, Types } from "./Model.ts";
import type { Declaration } from "./Permission.ts";
import type { Proof } from "./Proof.ts";
import type { Reference } from "./Reference.ts";
import type { Holds, Relation } from "./Relation.ts";
import { RelationshipStore } from "./Store.ts";

// Keep each relation paired with its subjects. An absent, widened or ambiguous change grants nothing.
type Choices<O extends string, R, H extends Holds, P extends string> = {
  [K in keyof R & string]: [R[K]] extends [Relation<infer S, H, infer C>]
    ? [Literal<C>] extends [never]
      ? never
      : C extends P
        ? { readonly object: Reference<O>; readonly relation: K; readonly subject: Reference<S> }
        : never
    : never;
}[keyof R & string];

type Allowed<P, H extends Holds> =
  Declaration<P> extends [infer T extends Types, infer O extends string, infer C extends string]
    ? Choices<O, T[O]["relations"], H, Literal<C>>
    : never;

type ArgumentsOf<F> = F extends Fact
  ? [object: F["object"], relation: F["relation"], subject: F["subject"]]
  : never;
type First<M> =
  M extends Model<infer T>
    ? {
        [O in keyof T & string]: ArgumentsOf<
          Choices<O, T[O]["relations"], "one", T[O]["permissions"]>
        >;
      }[keyof T & string]
    : never;

type Failed = PermissionsRefused | PermissionsUnavailable;
type Changed = Effect.Effect<void, Denied | Failed, RelationshipStore>;
type Started = Effect.Effect<void, NotFirst | Failed, RelationshipStore>;

const annotate = ({ object, relation }: Fact) =>
  Effect.annotateCurrentSpan({
    "kalfa.permissions.object": object,
    "kalfa.permissions.relation": relation,
  });

const change = (operation: "Write" | "Delete", span: string) =>
  Effect.fn(span)(function* <P>(proof: Proof<P>, { object, relation, subject }: Fact) {
    const fact = { object, relation, subject };
    yield* annotate(fact);
    const store = yield* RelationshipStore;
    yield* store.change(proof, { _tag: operation, fact });
  });

/** Add a relationship, replacing the holder of a one-relation. @category permissions */
export const write: <P>(proof: Proof<P>, fact: Allowed<NoInfer<P>, Holds>) => Changed = change(
  "Write",
  "permissions.write",
);

/** Remove one exact relationship from a many-relation. @category permissions */
const remove: <P>(proof: Proof<P>, fact: Allowed<NoInfer<P>, "many">) => Changed = change(
  "Delete",
  "permissions.delete",
);
export { remove as delete };

/** Give a one-relation its first holder, or replay that same request. @category permissions */
export const first: <M>(...args: First<M>) => Started = Effect.fn("permissions.first")(function* (
  object: string,
  relation: string,
  subject: string,
) {
  const fact = { object, relation, subject };
  yield* annotate(fact);
  const store = yield* RelationshipStore;
  yield* store.first(fact);
});
