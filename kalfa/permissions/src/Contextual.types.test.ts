import { expectTypeOf, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  type Denied,
  Model,
  Permission,
  type PermissionsUnavailable,
  type Proof,
  Relation,
  type RelationshipStore,
} from "./index.ts";

const model = Model.make("press")
  .type("writer", {})
  .type("book", { relations: { author: Relation.one(["writer"]) } })
  .type("page", {
    relations: { source: Relation.many(["book"], { change: "edit" }) },
    permissions: { edit: (r) => r.arrow("source", "author") },
  });

class Edit extends Permission<Edit>()("press/Edit", { model, on: "page", permission: "edit" }) {}

const calls = (text: string, step: Effect.Effect<number, "failed", Edit | "other">) => {
  const source = { subject: "book:b", relation: "source", object: "page:p" } as const;
  const author = { subject: "writer:w", relation: "author", object: "book:b" } as const;
  const contextual = [source, author] as const;
  const args = ["writer:w", "page:p"] as const;
  const checked = Edit.check(...args, { contextual });
  const guarded = step.pipe(Edit.guard(...args, { contextual }));

  expectTypeOf(checked).toEqualTypeOf<
    Effect.Effect<Proof<Edit>, Denied | PermissionsUnavailable, RelationshipStore>
  >();
  expectTypeOf(guarded).toEqualTypeOf<
    Effect.Effect<number, "failed" | Denied | PermissionsUnavailable, "other" | RelationshipStore>
  >();
  expectTypeOf(Edit.check(...args)).toEqualTypeOf<typeof checked>();
  expectTypeOf(step.pipe(Edit.guard(...args))).toEqualTypeOf<typeof guarded>();

  expectTypeOf<Parameters<typeof Edit.check>>().toEqualTypeOf<Parameters<typeof Edit.guard>>();
  for (const call of [Edit.check, Edit.guard]) {
    call(...args, { contextual: [{ subject: "writer:w", relation: "author", object: "book:b" }] });
    // @ts-expect-error a plain string is no subject reference
    call(...args, { contextual: [{ ...author, subject: text }] });
    // @ts-expect-error an unknown object type
    call(...args, { contextual: [{ ...source, object: "shelf:s" }] });
    // @ts-expect-error an unknown subject type
    call(...args, { contextual: [{ ...author, subject: "guest:g" }] });
    // @ts-expect-error source belongs to a page
    call(...args, { contextual: [{ ...source, object: "book:b" }] });
    // @ts-expect-error a book cannot be an author
    call(...args, { contextual: [{ ...author, subject: "book:b" }] });
    // @ts-expect-error a permission is no relation
    call(...args, { contextual: [{ ...source, relation: "edit" }] });
  }
};

it("X1 type: check and guard pair each fact with its model and keep the proof and step types", () => {
  expectTypeOf(calls).toBeFunction();
});
