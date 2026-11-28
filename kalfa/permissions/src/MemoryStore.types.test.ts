// S3, S4 and S5: what the memory store's seed accepts at compile time. They are checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs
// under vitest by path: each helper holds a law's lines, each line that must not compile sits in a thunk the helper never calls with its `@ts-expect-error`
// above it, and each `it` only names its helper. Every refusal is one line, so the directive sits on the line the compiler blames.
import { expectTypeOf, it } from "@effect/vitest";
import type { Layer } from "effect";
import { Model, Relation, type RelationshipStore } from "./index.ts";
import { layer } from "./MemoryStore.ts";

const library = Model.make("library")
  .type("reader", {})
  .type("book", { relations: { editor: Relation.many(["reader"]), author: Relation.one(["reader"]) } })
  .type("shelf", { relations: { keeper: Relation.one(["reader"]), holds: Relation.many(["book"]) } });

type Types = typeof library extends Model.Model<infer T> ? T : never;

// S3. Plant: type the seed as `ReadonlyArray<{ subject: string; relation: string; object: string }>`: the bad-relation line compiles, red.
const inlineSeed = () => {
  // A literal seed written inline infers with no type argument.
  const made = layer(library, [
    { subject: "reader:ann", relation: "editor", object: "book:dune" },
    { subject: "book:dune", relation: "holds", object: "shelf:top" },
  ]);

  expectTypeOf(made).toEqualTypeOf<Layer.Layer<RelationshipStore>>();

  // @ts-expect-error a relation the object's type does not declare
  const noRelation = () => layer(library, [{ subject: "reader:ann", relation: "nothing", object: "book:dune" }]);

  // @ts-expect-error a relation of another type than the object's
  const otherType = () => layer(library, [{ subject: "reader:ann", relation: "keeper", object: "book:dune" }]);

  // @ts-expect-error a subject of a type the relation does not list
  const noSubject = () => layer(library, [{ subject: "book:dune", relation: "editor", object: "book:dune" }]);

  // @ts-expect-error a plain text is no reference
  const noReference = () => layer(library, [{ subject: "ann", relation: "editor", object: "book:dune" }]);

  expectTypeOf([noRelation, otherType, noSubject, noReference]).toBeArray();
};

it("S3 type: inline seed: a literal seed written inline infers with no type argument, and a relation the object's type lacks or a subject type the relation does not list does not compile", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(inlineSeed).toBeFunction();
});

// S4. Plant: let the explicit `T` skip `Relationship<T>`: the bad line compiles, red.
const explicitSeed = () => {
  const typed = layer<Types>(library, [{ subject: "reader:ann", relation: "editor", object: "book:dune" }]);

  expectTypeOf(typed).toEqualTypeOf<Layer.Layer<RelationshipStore>>();

  // @ts-expect-error the same refusal with an explicit type argument
  const noRelation = () => layer<Types>(library, [{ subject: "reader:ann", relation: "nothing", object: "book:dune" }]);

  expectTypeOf(noRelation).toBeFunction();
};

it("S4 type: explicit seed: a seed with an explicit type argument checks the same as an inline one", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(explicitSeed).toBeFunction();
});

// S5. Plant: accept `string` in `Relationship`'s relation: the widened line compiles, red.
const heldSeed = () => {
  const frozen = [{ subject: "reader:ann", relation: "editor", object: "book:dune" }] as const;

  const mixed = [
    { subject: "reader:ann", relation: "editor", object: "book:dune" },
    { subject: "reader:ann", relation: "keeper", object: "shelf:top" },
  ] as const;

  expectTypeOf(layer(library, frozen)).toEqualTypeOf<Layer.Layer<RelationshipStore>>();
  expectTypeOf(layer(library, mixed)).toEqualTypeOf<Layer.Layer<RelationshipStore>>();

  const widened: Array<{ subject: string; relation: string; object: string }> = [];

  // @ts-expect-error a seed widened to plain texts is no seed of the model
  const refused = () => layer(library, widened);

  expectTypeOf(refused).toBeFunction();
};

it("S5 type: held seed: a seed held in a variable first compiles as const or as a union of facts of two object types, and not widened to texts", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(heldSeed).toBeFunction();
});
