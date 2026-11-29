// F3: a proof is no Schema, and no literal is one. The type lines are checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs under
// vitest by path: the helper holds them, each line that must not compile sits in a thunk the helper never calls with its `@ts-expect-error` above it, and the
// `it` runs a real proof through `Schema.isSchema`.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { Model, Permission, type Proof, Relation } from "./index.ts";
import * as PermissionsMemory from "./MemoryStore.ts";

const library = Model.make("library")
  .type("reader", {})
  .type("book", { relations: { editor: Relation.many(["reader"]) }, permissions: { edit: (r) => r.union("editor") } });

class MayEdit extends Permission<MayEdit>()("t2092/proof/MayEdit", {
  model: library,
  on: "book",
  permission: "edit",
}) {}

// F3. Plant: export the brand symbol of `Proof`: the literal line compiles, red; make a proof a Schema: the `isSchema` line is red.
const proofTypes = () => {
  // @ts-expect-error an object literal with the three fields is no proof of the class
  const literal: Proof<MayEdit, "t2092/proof/MayEdit"> = {
    subject: "reader:ann",
    permission: "edit",
    object: "book:dune",
  };

  expectTypeOf(literal).toBeObject();
  expectTypeOf<Proof<MayEdit, "t2092/proof/MayEdit">>().not.toExtend<Schema.Top>();
  expectTypeOf<Proof<MayEdit, "t2092/proof/MayEdit">["object"]>().toEqualTypeOf<string>();
};

// F5. Plant: give the id of `Proof` a default (`Id extends string = string`): the line below compiles, red.
const nameTypes = () => {
  // @ts-expect-error a proof is named by its class and the class's id: the class alone is no type, so no helper can be typed to refuse its own class's proof
  const alone = (_proof: Proof<MayEdit>) => 0;

  expectTypeOf(alone).toBeFunction();
};

it("F5 type: proof name: `Proof<MayEdit>` with no id is no type, so a helper typed so cannot refuse its own class's proof", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(nameTypes).toBeFunction();
});

it.effect(
  "F3 scenario: proof seal: an object literal typed as a proof does not compile, and a proof is no Schema",
  () =>
    Effect.gen(function* () {
      // scenario: one real proof of one made-up model; no generated input says what a proof is. The type lines need tsc, which the lead runs after the build.
      expectTypeOf(proofTypes).toBeFunction();

      const proof = yield* MayEdit.check("reader:ann", "book:dune").pipe(
        Effect.provide(
          PermissionsMemory.layer(library, [{ subject: "reader:ann", relation: "editor", object: "book:dune" }]),
        ),
      );

      expect(Schema.isSchema(proof), "a proof is no Schema").toBe(false);
    }),
);
