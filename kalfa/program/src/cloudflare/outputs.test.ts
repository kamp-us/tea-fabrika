// O5: the tag a `refused` entry names (ticket 3226). `readTag` reads a step's typed failure: the first `Fail` reason's `_tag` when it is a
// string, else an `Error`'s `name`, else the value's `typeof`. Pure, so the law calls it straight, in memory.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Schema } from "effect";

import { readTag } from "./internal/outputs.ts";
import { between, check, pick } from "./Runner.test-support.ts";

class Late extends Schema.TaggedError<Late, { readonly brand: unique symbol }>()("Late", {}) {}

class Gone extends Schema.TaggedError<Gone, { readonly brand: unique symbol }>()("Gone", {
  at: Schema.Int,
}) {}

/** One typed failure, and the tag a `refused` entry names for it. */
interface Failed {
  readonly error: unknown;
  readonly tag: string;
}

const texts = Arbitrary.schema(Schema.String);

const oneOf = <A>(choices: ReadonlyArray<Arbitrary.Arbitrary<A>>): Arbitrary.Arbitrary<A> =>
  Arbitrary.flatMap(pick(choices), (choice) => choice);

/** An `Error` subclass whose own `name` is `name`. */
const namedError = (name: string): Error => {
  class Named extends Error {
    override readonly name = name;
  }

  return new Named("a step failed");
};

/** (c) every kind of typed failure a step may fail with. */
const failures: Arbitrary.Arbitrary<Failed> = oneOf<Failed>([
  Arbitrary.map(pick([0]), (): Failed => ({ error: new Late(), tag: "Late" })),
  Arbitrary.map(between(-9, 9), (at): Failed => ({ error: new Gone({ at }), tag: "Gone" })),
  Arbitrary.map(texts, (tag): Failed => ({ error: { _tag: tag, why: "plain" }, tag })),
  Arbitrary.map(between(-9, 9), (tag): Failed => ({ error: { _tag: tag }, tag: "object" })),
  Arbitrary.map(texts, (name): Failed => ({ error: namedError(name), tag: name })),
  Arbitrary.map(texts, (text): Failed => ({ error: text, tag: "string" })),
  Arbitrary.map(between(-9, 9), (n): Failed => ({ error: n, tag: "number" })),
  Arbitrary.map(pick([0]), (): Failed => ({ error: undefined, tag: "undefined" })),
]);

// O5. Plants: `String(error)`; read `_tag` with no check that it is a string (red on the numeric `_tag`); take the last `Fail` reason.
it.effect.prop(
  "O5 property: readTag of any typed failure gives the first Fail reason's _tag when it is a string, else an Error's name, else its typeof, for a cause of one Fail and of two",
  { first: failures, second: failures, two: pick([false, true]) },
  ({ first, second, two }) =>
    Effect.sync(() => {
      const cause = two
        ? Cause.combine(Cause.fail(first.error), Cause.fail(second.error))
        : Cause.fail(first.error);

      expect(readTag(cause), "the first failure's tag").toBe(first.tag);
    }),
  check(200),
);
