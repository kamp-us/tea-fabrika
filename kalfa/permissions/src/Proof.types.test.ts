// F3: a proof is no Schema, and no literal is one. The type lines are checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs under
// vitest by path: the helper holds them, each line that must not compile sits in a thunk the helper never calls with its `@ts-expect-error` above it, and the
// `it` runs a real proof through `Schema.isSchema` and reads the root's exports.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import * as Permissions from "./index.ts";
import { Model, Permission, type Proof, Relation } from "./index.ts";
import * as PermissionsMemory from "./MemoryStore.ts";

const library = Model.make("library")
  .type("reader", {})
  .type("book", {
    relations: { editor: Relation.many(["reader"]) },
    permissions: { edit: (r) => r.union("editor") },
  });

class MayEdit extends Permission<MayEdit>()("t2092/proof/MayEdit", {
  model: library,
  on: "book",
  permission: "edit",
}) {}

// F3. Plant: make the brand of `Proof` optional, as an exported brand a caller could write would be: the literal line compiles, red; make a proof a Schema:
// the `isSchema` line is red.
const proofTypes = () => {
  // @ts-expect-error an object literal with the three fields is no proof of the class
  const literal: Proof<MayEdit> = {
    subject: "reader:ann",
    permission: "edit",
    object: "book:dune",
  };

  expectTypeOf(literal).toBeObject();
  expectTypeOf<Proof<MayEdit>>().not.toExtend<Schema.Top>();
  expectTypeOf<Proof<MayEdit>["object"]>().toEqualTypeOf<string>();
};

it.effect(
  "F3 type and scenario: proof seal: an object literal typed as a proof does not compile, a proof is no Schema, and the root exports no proof Schema",
  () =>
    Effect.gen(function* () {
      // scenario: one real proof of one made-up model; no generated input says what a proof is.
      expectTypeOf(proofTypes).toBeFunction();

      const proof = yield* MayEdit.check("reader:ann", "book:dune").pipe(
        Effect.provide(
          PermissionsMemory.layer(library, [
            { subject: "reader:ann", relation: "editor", object: "book:dune" },
          ]),
        ),
      );

      expect(Schema.isSchema(proof), "a proof is no Schema").toBe(false);
      expect(
        Object.keys(Permissions).filter((name) => name.includes("Proof")),
        "the root exports no proof value, Schema or other",
      ).toEqual([]);
    }),
);
