// Y1, what `make` answers, in types: the signer's own error and needs, and nothing else. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each
// `@ts-expect-error` below is a mistake the plan names, and it must stay a compile error. The helper holds the law's lines and takes its values as parameters, and its `it` only names it,
// so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import { Context, type Effect, Effect as E, Schema } from "effect";

import type * as Change from "./Change.ts";
import type * as Ids from "./Ids.ts";
import type * as Signed from "./Signed.ts";
import * as Made from "./Signed.ts";

/** The signer's own error: a key that is missing, and a store that is down. */
class SecretMissing extends Schema.TaggedError<SecretMissing, { readonly brand: unique symbol }>()(
  "SecretMissing",
  {},
) {}

class SecretsUnavailable extends Schema.TaggedError<
  SecretsUnavailable,
  { readonly brand: unique symbol }
>()("SecretsUnavailable", {}) {}

/** What a signer made on Secrets needs: a proof that the caller may sign with the key, and the Secrets service. */
class MaySignWith extends Context.Service<MaySignWith, { readonly name: string }>()(
  "MaySignWith",
) {}

class Secrets extends Context.Service<Secrets, { readonly open: boolean }>()("Secrets") {}

// Y1. Plant: type `make`'s error as `unknown` (the union line fails); drop `R` from its answer (the needs line fails); make `key` optional on `Signer` (the no-key line compiles).
const makeTypes = (change: Change.Change, key: Ids.KeyId, bytes: Uint8Array) => {
  // A signer written as a literal over `Effect.succeed` fails with nothing and needs nothing.
  const literal = Made.make(change, { key, sign: () => E.succeed(bytes) });
  expectTypeOf(literal).toEqualTypeOf<Effect.Effect<Signed.Signed, never, never>>();

  // Explicit type arguments give the error and the needs they name.
  const explicit = Made.make<SecretMissing, MaySignWith>(change, {
    key,
    sign: () =>
      E.gen(function* () {
        yield* MaySignWith;

        return bytes;
      }),
  });

  expectTypeOf(explicit).toEqualTypeOf<Effect.Effect<Signed.Signed, SecretMissing, MaySignWith>>();

  // A signer typed with a union error and two needs passes both on, whole.
  const wide: Signed.Signer<SecretMissing | SecretsUnavailable, MaySignWith | Secrets> = {
    key,
    sign: () =>
      E.gen(function* () {
        yield* MaySignWith;
        yield* Secrets;

        return bytes;
      }),
  };

  expectTypeOf(Made.make(change, wide)).toEqualTypeOf<
    Effect.Effect<Signed.Signed, SecretMissing | SecretsUnavailable, MaySignWith | Secrets>
  >();

  // A signer typed with no error and no needs gives none.
  const plain: Signed.Signer<never, never> = { key, sign: () => E.succeed(bytes) };
  expectTypeOf(Made.make(change, plain)).toEqualTypeOf<
    Effect.Effect<Signed.Signed, never, never>
  >();

  // A signer shaped like a Secrets key's sign shows both of its needs, and both errors, and no other.
  const secrets = {
    key,
    sign: (
      _bytes: Uint8Array,
    ): Effect.Effect<Uint8Array, SecretMissing | SecretsUnavailable, MaySignWith | Secrets> =>
      E.gen(function* () {
        yield* MaySignWith;
        yield* Secrets;

        return bytes;
      }),
  };

  expectTypeOf(Made.make(change, secrets)).toEqualTypeOf<
    Effect.Effect<Signed.Signed, SecretMissing | SecretsUnavailable, MaySignWith | Secrets>
  >();

  // A signer has its key, and signs bytes.
  // @ts-expect-error a signer without a key does not compile
  const noKey = Made.make(change, { sign: () => E.succeed(bytes) });
  // @ts-expect-error a signer that signs a text does not compile
  const textSign = Made.make(change, { key, sign: (_text: string) => E.succeed(bytes) });
  // @ts-expect-error a signer that answers a text does not compile
  const textAnswer = Made.make(change, { key, sign: () => E.succeed("signature") });

  return [literal, explicit, noKey, textSign, textAnswer];
};

it("Y1 type: make gives the signer's own error and needs and nothing else, written as a literal, with type arguments, as a union, with none and as Secrets signs, and a signer with no key or a text to sign does not compile", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(makeTypes).toBeFunction();
});
