// R1, C1 and G1: the types of a permission class, its check and its guard. They are checked by the compiler (`tsc`, and the root `typecheck`), and the file
// also runs under vitest by path: each helper holds a law's lines, each line that must not compile sits in a thunk the helper never calls with its
// `@ts-expect-error` above it, and each `it` only names its helper. Every refusal is one line, so the directive sits on the line the compiler blames. The
// model is made up: the package names no app's words.
import { expectTypeOf, it } from "@effect/vitest";
import { Effect } from "effect";

import type { Denied, PermissionsUnavailable, Proof } from "./index.ts";
import { Model, Permission, Relation, RelationshipStore } from "./index.ts";

const library = Model.make("library")
  .type("reader", {})
  .type("book", {
    relations: {
      author: Relation.one(["reader"], { change: "retitle" }),
      editor: Relation.many(["reader"], { change: "retitle" }),
    },
    permissions: {
      retitle: (r) => r.union("author"),
      edit: (r) => r.union("author", "editor"),
      read: (r) => r.union("edit"),
    },
  })
  .type("shelf", {
    relations: { keeper: Relation.one(["reader"]) },
    permissions: { hold: (r) => r.union("keeper") },
  });

class MayEdit extends Permission<MayEdit>()("t2092/types/MayEdit", {
  model: library,
  on: "book",
  permission: "edit",
}) {}

class MayRead extends Permission<MayRead>()("t2092/types/MayRead", {
  model: library,
  on: "book",
  permission: "read",
}) {}

// R1. Plant: type the subject as a plain `string`: the plain-string line compiles, red; type the object as `Reference<keyof T>`: the other-type line
// compiles, red.
const referenceTypes = (text: string) => {
  // A declared type of subject and an object of `on` compile, and so does a subject of any declared type.
  expectTypeOf(MayEdit.check("reader:ann", "book:dune")).not.toBeAny();
  expectTypeOf(MayEdit.check("book:dune", "book:dune")).not.toBeAny();
  expectTypeOf(MayEdit.guard("shelf:top", "book:dune")).not.toBeAny();

  // @ts-expect-error a plain string is no reference
  const plainSubject = () => MayEdit.check(text, "book:dune");
  // @ts-expect-error a plain string is no reference, as the object either
  const plainObject = () => MayEdit.check("reader:ann", text);
  // @ts-expect-error an object of another declared type than `on`
  const otherObject = () => MayEdit.check("reader:ann", "reader:ann");
  // @ts-expect-error a subject of a type the model never declared
  const undeclared = () => MayEdit.check("room:ann", "book:dune");
  // @ts-expect-error a guard takes the same references
  const guarded = () => MayEdit.guard(text, "book:dune");
  // @ts-expect-error and refuses an object of another type the same way
  const guardedOther = () => MayEdit.guard("reader:ann", "shelf:top");

  return [plainSubject, plainObject, otherObject, undeclared, guarded, guardedOther];
};

it("R1 type: reference types: check and guard take a Reference of a declared type as subject and of `on` as object, and a plain string, an object of another type and an undeclared subject type do not compile", () => {
  expectTypeOf(referenceTypes).toBeFunction();
});

// C1. Plant: type the error as `Denied` only: the error line is red; make `Proof` covariant in `P`: the `never` line is red.
const checkTypes = () => {
  const checked = MayEdit.check("reader:ann", "book:dune");

  expectTypeOf<Effect.Success<typeof checked>>().toEqualTypeOf<Proof<MayEdit>>();
  expectTypeOf<Effect.Error<typeof checked>>().toEqualTypeOf<Denied | PermissionsUnavailable>();
  expectTypeOf<Effect.Services<typeof checked>>().toEqualTypeOf<RelationshipStore>();

  // Each class has a proof of its own, and a proof of one class fits no other.
  expectTypeOf<Effect.Success<ReturnType<typeof MayRead.check>>>().toEqualTypeOf<Proof<MayRead>>();
  expectTypeOf<Proof<MayRead>>().not.toExtend<Proof<MayEdit>>();
  expectTypeOf<Proof<MayEdit>>().not.toExtend<Proof<MayRead>>();
  // `P` is invariant: a proof of nothing fits no class's slot.
  expectTypeOf<Proof<never>>().not.toExtend<Proof<MayEdit>>();
};

it("C1 type: check type: a check is an Effect of the class's own proof that fails Denied or PermissionsUnavailable and needs the RelationshipStore, with no annotation", () => {
  expectTypeOf(checkTypes).toBeFunction();
});

/** What running an Effect takes: one that needs nothing. */
const run = <A, E>(effect: Effect.Effect<A, E, never>): Effect.Effect<A, E, never> => effect;

// G1. Plant: type the guard's `R` as `R | RelationshipStore`: the removal line is red; type it as `Exclude<R, unknown>`: the other-guard line is red; default
// `Self` to `unknown`: the no-class line compiles, red.
const guardTypes = () => {
  const step = Effect.gen(function* () {
    const proof = yield* MayEdit;

    return proof.object;
  });

  // A step that needs a proof needs the class, and says so, so it is no Effect that needs nothing and does not run unguarded.
  expectTypeOf<Effect.Services<typeof step>>().toEqualTypeOf<MayEdit>();
  expectTypeOf<Effect.Success<typeof step>>().toEqualTypeOf<string>();
  expectTypeOf(step).not.toExtend<Effect.Effect<string>>();

  // The Effect language service says the same as the compiler here, so its own report is turned off for this one line.
  // @ts-expect-error a step that needs a proof does not run until its guard is piped on
  // @effect-diagnostics-next-line missingEffectContext:off
  const unguarded = () => expectTypeOf(run).toBeCallableWith(step);

  // Its own guard removes the class from the needs and adds the store.
  const guarded = step.pipe(MayEdit.guard("reader:ann", "book:dune"));

  expectTypeOf<Effect.Services<typeof guarded>>().toEqualTypeOf<RelationshipStore>();
  expectTypeOf(run).toBeCallableWith(
    Effect.provideService(guarded, RelationshipStore, {
      read: Effect.die("no read"),
      first: () => Effect.die("no first"),
      change: () => Effect.die("no change"),
    }),
  );
  expectTypeOf<Effect.Error<typeof guarded>>().toEqualTypeOf<Denied | PermissionsUnavailable>();
  expectTypeOf<Effect.Success<typeof guarded>>().toEqualTypeOf<string>();

  // Another permission's guard leaves the class in the needs.
  const wrong = step.pipe(MayRead.guard("reader:ann", "book:dune"));

  expectTypeOf<Effect.Services<typeof wrong>>().toEqualTypeOf<MayEdit | RelationshipStore>();

  // A check's proof, provided, removes the class too, and adds nothing.
  const provided = (proof: Proof<MayEdit>) => step.pipe(MayEdit.provide(proof));

  expectTypeOf<Effect.Services<ReturnType<typeof provided>>>().toEqualTypeOf<never>();

  // @ts-expect-error another class's proof is not provided for this one
  const otherProof = (proof: Proof<MayRead>) => step.pipe(MayEdit.provide(proof));

  const orphan = () =>
    // @ts-expect-error a permission is made in a class of its own: Permission<Self>()
    Permission()("t2092/types/Orphan", { model: library, on: "book", permission: "edit" });

  return [unguarded, otherProof, orphan];
};

it("G1 type: guard types: a step that needs a proof does not compile until its guard is piped on, its own guard and a check's proof remove the class, another permission's guard does not, and Permission() with no class does not compile", () => {
  expectTypeOf(guardTypes).toBeFunction();
});
