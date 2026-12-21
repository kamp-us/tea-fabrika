import { expectTypeOf, it } from "@effect/vitest";
import { Effect, Result } from "effect";

import {
  type Denied,
  type PermissionsUnavailable,
  type Proof,
  RelationshipStore,
} from "./index.ts";
import { Appoint, Retitle } from "./Relationships.test-support.ts";

type Answer = Result.Result<Proof<Retitle>, Denied>;

const calls = Effect.gen(function* () {
  const store = yield* RelationshipStore;
  const kept = yield* store.read;
  const subject = "reader:a";
  const object = "book:one";
  const fact = { subject, object, relation: "author" } as const;
  const answer = Retitle.checkIn(kept, subject, object);
  expectTypeOf(answer).toEqualTypeOf<Answer>();
  expectTypeOf(
    Retitle.checkIn(kept, subject, object, { contextual: [fact] }),
  ).toEqualTypeOf<Answer>();
  expectTypeOf(Retitle.checkIn).parameters.toEqualTypeOf<
    [typeof kept, ...Parameters<typeof Retitle.check>]
  >();
  if (Result.isSuccess(answer)) {
    const step = Effect.gen(function* () {
      yield* Retitle;
      return yield* Appoint;
    }).pipe(Retitle.provide(answer.success));
    expectTypeOf(step).toEqualTypeOf<Effect.Effect<Proof<Appoint>, never, Appoint>>();
    // @ts-expect-error each permission class has its own proof
    void Appoint.provide(answer.success);
  }
  // @ts-expect-error a list is no store read
  void Retitle.checkIn([fact], subject, object);
  // @ts-expect-error undeclared subject type
  void Retitle.checkIn(kept, "unknown:a", object);
  // @ts-expect-error retitle applies to books
  void Retitle.checkIn(kept, subject, "press:one");
  // @ts-expect-error a press cannot be an author
  void Retitle.checkIn(kept, subject, object, { contextual: [{ ...fact, subject: "press:p" }] });
});

it("I1 type: checkIn takes a store read and check arguments and gives only proof or denial", () => {
  expectTypeOf(calls).toEqualTypeOf<
    Effect.Effect<void, PermissionsUnavailable, RelationshipStore>
  >();
});
