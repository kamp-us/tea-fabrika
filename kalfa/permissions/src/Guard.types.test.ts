// G2: a sibling's `{ guard }` option infers from a guard of this package, and a sibling's proof key takes the class. The siblings are stand-ins shaped as the
// ticket says Reconciliation's option and Secrets' proof key are shaped, since neither package may be imported here. They are checked by the compiler (`tsc`, and
// the root `typecheck`), and the file also runs under vitest by path: the helper holds the law's lines and the `it` only names it.
import { expectTypeOf, it } from "@effect/vitest";
import { type Context, Effect } from "effect";

import {
  type Denied,
  Model,
  Permission,
  type PermissionsUnavailable,
  Relation,
  type RelationshipStore,
} from "./index.ts";

const library = Model.make("library")
  .type("reader", {})
  .type("book", {
    relations: { editor: Relation.many(["reader"]) },
    permissions: { edit: (r) => r.union("editor") },
  })
  .type("secret", {
    relations: { holder: Relation.many(["reader"]) },
    permissions: { fetch: (r) => r.union("holder") },
  });

class MayEdit extends Permission<MayEdit>()("t2092/guard/MayEdit", {
  model: library,
  on: "book",
  permission: "edit",
}) {}

class MayFetch extends Permission<MayFetch>()("t2092/guard/MayFetch", {
  model: library,
  on: "secret",
  permission: "fetch",
}) {}

/** Reconciliation's shape: a step that needs a proof `P`, and a `guard` option that gives the guard for the object it works on. */
const reconcile = <A, E, P, GE, GR>(
  step: Effect.Effect<A, E, P>,
  object: `book:${string}`,
  options: {
    readonly guard: (
      object: `book:${string}`,
    ) => (self: Effect.Effect<A, E, P>) => Effect.Effect<A, GE, GR>;
  },
): Effect.Effect<A, GE, GR> => options.guard(object)(step);

/** Secrets' shape: a secret declared with the proof key its fetch needs, a key whose value has an `object` text. */
const secret = <const N extends string, I>(
  name: N,
  options: { readonly fetch: Context.Key<I, { readonly object: string }> },
) =>
  Object.assign(
    Effect.map(options.fetch, (proof) => proof.object),
    { name, object: `secret:${name}` as const },
  );

// G2. Plant: type the object as `Reference<keyof T>`: these lines still compile, and R1 is red; give `Proof` a field no `{ object: string }` reader can see in
// place of `object`: the Secrets line fails, red.
const guardOptionTypes = () => {
  const step = Effect.gen(function* () {
    const proof = yield* MayEdit;

    return proof.object;
  });

  // Reconciliation's shape: the option infers with no annotation and no cast.
  const reconciled = reconcile(step, "book:dune", {
    guard: (object) => MayEdit.guard("reader:ann", object),
  });

  expectTypeOf<Effect.Success<typeof reconciled>>().toEqualTypeOf<string>();
  expectTypeOf<Effect.Error<typeof reconciled>>().toEqualTypeOf<Denied | PermissionsUnavailable>();
  expectTypeOf<Effect.Services<typeof reconciled>>().toEqualTypeOf<RelationshipStore>();

  // The class itself is the proof key a secret takes, and its guard on the secret's own object compiles.
  const TurnKey = secret("transport/turn-key", { fetch: MayFetch });
  const guarded = TurnKey.pipe(MayFetch.guard("reader:ann", TurnKey.object));

  expectTypeOf<Effect.Services<typeof TurnKey>>().toEqualTypeOf<MayFetch>();
  expectTypeOf<Effect.Services<typeof guarded>>().toEqualTypeOf<RelationshipStore>();
  expectTypeOf(TurnKey.object).toEqualTypeOf<"secret:transport/turn-key">();
};

it("G2 type: sibling option: a sibling's { guard } option infers Denied, PermissionsUnavailable and the RelationshipStore with no annotation, and a sibling's proof key takes the class itself", () => {
  expectTypeOf(guardOptionTypes).toBeFunction();
});
