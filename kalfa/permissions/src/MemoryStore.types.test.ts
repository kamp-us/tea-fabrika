// S3: what the memory store's seed accepts at compile time. It is checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs under
// vitest by path: the helper holds the law's lines, each line that must not compile sits in a thunk the helper never calls with its `@ts-expect-error` above
// it, and the `it` only names the helper. Every refusal is one line, so the directive sits on the line the compiler blames.
import { expectTypeOf, it } from "@effect/vitest";
import type { Layer } from "effect";

import { Model, Relation, type RelationshipStore } from "./index.ts";
import { layer } from "./MemoryStore.ts";

const library = Model.make("library")
  .type("reader", {})
  .type("book", {
    relations: { editor: Relation.many(["reader"]), author: Relation.one(["reader"]) },
  })
  .type("shelf", {
    relations: { keeper: Relation.one(["reader"]), holds: Relation.many(["book"]) },
  });

// S3. Plant: type the seed as `ReadonlyArray<{ subject: string; relation: string; object: string }>`: the bad-relation lines compile, red.
const seedTypes = (relation: string) => {
  // A literal seed written inline infers with no type argument, over facts of two object types.
  const made = layer(library, [
    { subject: "reader:ann", relation: "editor", object: "book:dune" },
    { subject: "book:dune", relation: "holds", object: "shelf:top" },
  ]);

  expectTypeOf(made).toEqualTypeOf<Layer.Layer<RelationshipStore>>();

  const noRelation = () =>
    // @ts-expect-error a relation the object's type does not declare
    layer(library, [{ subject: "reader:ann", relation: "nothing", object: "book:dune" }]);
  const otherType = () =>
    // @ts-expect-error a relation of another type than the object's
    layer(library, [{ subject: "reader:ann", relation: "keeper", object: "book:dune" }]);
  const noSubject = () =>
    // @ts-expect-error a subject of a type the relation does not list
    layer(library, [{ subject: "book:dune", relation: "editor", object: "book:dune" }]);
  // @ts-expect-error a relation typed as a plain string
  const plain = () => layer(library, [{ subject: "reader:ann", relation, object: "book:dune" }]);
  const noReference = () =>
    // @ts-expect-error a plain text is no reference
    layer(library, [{ subject: "ann", relation: "editor", object: "book:dune" }]);

  return [noRelation, otherType, noSubject, plain, noReference];
};

it("S3 type: seed types: a literal seed infers with no annotation, and a relation the object's type lacks, a subject type the relation does not list and a relation typed string do not compile", () => {
  expectTypeOf(seedTypes).toBeFunction();
});
