// Real calls checked by tsc. The helpers are never run.
import { expectTypeOf, it } from "@effect/vitest";
import type { AdmissionRefused, IdReused, TooBig } from "@kalfa/ledger";
import { Effect } from "effect";

import {
  type Denied,
  type NotFirst,
  type PermissionsRefused,
  type PermissionsUnavailable,
  type Proof,
  type RelationshipStore,
  Relationships,
  Relation,
  Permission,
  Model,
} from "./index.ts";
import { Appoint, model, Retitle } from "./Relationships.test-support.ts";

type Failed = PermissionsRefused | PermissionsUnavailable;
type Changed = Effect.Effect<void, Denied | Failed, RelationshipStore>;
type Started = Effect.Effect<void, NotFirst | Failed, RelationshipStore>;

const object = "book:dune";
const subject = "reader:a";
const editor = { object, relation: "editor", subject } as const;

const calls = Effect.gen(function* () {
  const proof = yield* Retitle.check(subject, object);
  const other = yield* Appoint.check(subject, object);
  expectTypeOf(Relationships.write(proof, editor)).toEqualTypeOf<Changed>();
  expectTypeOf(Relationships.delete(proof, editor)).toEqualTypeOf<Changed>();
  expectTypeOf(
    Relationships.first<typeof model>(object, "author", subject),
  ).toEqualTypeOf<Started>();
  expectTypeOf(
    Relationships.first<typeof model>("press:p", "founder", subject),
  ).toEqualTypeOf<Started>();
  yield* Relationships.write(proof, { object, relation: "author", subject });
  yield* Relationships.write(proof, { object, relation: "printer", subject: "press:p" });
  yield* Relationships.delete(other, { object, relation: "delegate", subject });

  // @ts-expect-error a write needs proof
  void Relationships.write(editor);
  // @ts-expect-error a delete needs proof
  void Relationships.delete(editor);
  // @ts-expect-error appoint changes delegate only
  void Relationships.write(other, editor);
  // @ts-expect-error appoint cannot delete an editor
  void Relationships.delete(other, editor);
  // @ts-expect-error another object type
  void Relationships.write(proof, { ...editor, object: "press:p" });
  // @ts-expect-error no such relation
  void Relationships.write(proof, { ...editor, relation: "unknown" });
  // @ts-expect-error a printer can be a press, an editor cannot
  void Relationships.write(proof, { ...editor, subject: "press:p" });
  // @ts-expect-error wrong subject for delete
  void Relationships.delete(proof, { ...editor, subject: "press:p" });
  // @ts-expect-error no change permission
  void Relationships.write(proof, { ...editor, relation: "source" });
  // @ts-expect-error no change permission
  void Relationships.delete(proof, { ...editor, relation: "reviewer" });
  // @ts-expect-error one holder cannot be deleted
  void Relationships.delete(proof, { ...editor, relation: "author" });
  // @ts-expect-error many holders
  void Relationships.first<typeof model>(object, "editor", subject);
  // @ts-expect-error no change permission
  void Relationships.first<typeof model>(object, "source", subject);
  // @ts-expect-error publisher must be a press
  void Relationships.first<typeof model>(object, "publisher", subject);
  // @ts-expect-error a founder belongs on a press
  void Relationships.first<typeof model>(object, "founder", subject);
  // @ts-expect-error supply the model
  void Relationships.first(object, "author", subject);
});

const guarded = Effect.gen(function* () {
  const proof = yield* Retitle;
  expectTypeOf(proof).toEqualTypeOf<Proof<Retitle>>();
  yield* Relationships.write(proof, editor);
  yield* Relationships.delete(proof, editor);
  // @ts-expect-error a guard gives exactly its own permission
  void Relationships.write(proof, { ...editor, relation: "delegate" });
}).pipe(Retitle.guard(subject, object));

const uncertain = (change: "edit" | "read") => {
  const uncertainModel = Model.make("draft").type("book", {
    relations: { author: Relation.one(["book"], { change }) },
    permissions: { edit: (r) => r.union("author"), read: (r) => r.union("author") },
  });
  class Edit extends Permission<Edit>()("t2095/Uncertain", {
    model: uncertainModel,
    on: "book",
    permission: "edit",
  }) {}
  // @ts-expect-error the change permission must be known
  void Relationships.first<typeof uncertainModel>(object, "author", object);
  return (proof: Proof<Edit>) =>
    // @ts-expect-error the proof may not authorize the change
    Relationships.write(proof, { object, relation: "author", subject: object });
};

it("C1 type: changes require the declared permission, object, relation, cardinality and subject", () => {
  expectTypeOf(calls).toEqualTypeOf<Changed>();
  expectTypeOf(guarded).toEqualTypeOf<Changed>();
  expectTypeOf(uncertain).toBeFunction();
});

it("C7 type: only the three store refusals are reasons and catchReason narrows them", () => {
  expectTypeOf<PermissionsRefused["reason"]>().toEqualTypeOf<
    AdmissionRefused | TooBig | IdReused
  >();
  const caught = calls.pipe(
    Effect.catchReason("PermissionsRefused", "TooBig", (reason) => Effect.succeed(reason)),
  );
  expectTypeOf<Effect.Success<typeof caught>>().toEqualTypeOf<void | TooBig>();
});
