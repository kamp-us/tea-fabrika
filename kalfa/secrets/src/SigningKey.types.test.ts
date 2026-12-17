// D2 and D9, the types of a declared signing key: what signing needs and fails with, what a library that asks for a kind of key sees, which algorithms and
// places the compiler refuses, and which names. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each
// `@ts-expect-error` below is a mistake the plan names, and it must stay a compile error. The helpers hold the laws' lines, and each `it` only names its
// helper, so the file also runs under vitest by path and holds no value the types alone could give.
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Schema } from "effect";

import type * as Errors from "./Errors.ts";
import type * as PublicKeys from "./PublicKeys.ts";
import type * as Secrets from "./Secrets.ts";
import * as Signature from "./Signature.ts";
import type * as Signer from "./Signer.ts";
import * as SigningKey from "./SigningKey.ts";
import type * as Store from "./Store.ts";

class MaySignWith extends Context.Service<MaySignWith, { readonly object: string }>()(
  "@kalfa/secrets/types/MaySignWith",
) {}

class MayRotate extends Context.Service<MayRotate, { readonly object: string }>()(
  "@kalfa/secrets/types/MayRotate",
) {}

/** What a library that signs asks for: a kind of key, and no permission named (the shape of 1953's `appLogin`). */
const appLogin = <R, E>(
  key: SigningKey.Any<Signature.RsaPkcs1v15, R, E>,
  appId: string,
): Effect.Effect<
  SigningKey.Signed<Signature.RsaPkcs1v15>,
  Errors.SecretMissing | Errors.SecretsUnavailable | Errors.SecretsRefused | E,
  R | Secrets.Secrets
> => key.sign(new TextEncoder().encode(appId));

// D2. Plant: leave `SecretsRefused` out of `sign`'s error type; type `sign`'s needs as `Secrets` only (the "shows MaySignWith" line fails); widen `Any`'s algorithm to `Signature.Algorithm` (the union line compiles);
// make `place` optional (the place lines compile); give a given key a `rotate` (its line compiles); type the success of `publicKey` as a `Signer.PrivateKey`
// (the private-key line fails); let `publicKey` need `MaySignWith` (the needs line fails).
const keyTypes = (everyAlgorithm: SigningKey.SigningKey<Signature.Algorithm, MaySignWith>) => {
  const AppKey = SigningKey.given("github/app-key", {
    algorithm: Signature.rsaPkcs1v15Sha256,
    sign: MaySignWith,
    place: "memory",
  });

  const EdKey = SigningKey.given("github/ed-key", {
    algorithm: Signature.ed25519,
    sign: MaySignWith,
    place: "store",
  });

  const Rotating = SigningKey.make("github/rotating-key", {
    algorithm: Signature.rsaPkcs1v15Sha256,
    sign: MaySignWith,
    rotate: MayRotate,
    place: "runtime",
  });

  const signed = AppKey.sign(new Uint8Array(0));

  // A sign gives a signature with its version and algorithm, fails as a fetch does, and needs the proof key and the service.
  expectTypeOf<Effect.Success<typeof signed>>().toEqualTypeOf<
    SigningKey.Signed<Signature.RsaPkcs1v15>
  >();
  expectTypeOf<Effect.Error<typeof signed>>().toEqualTypeOf<
    Errors.SecretMissing | Errors.SecretsUnavailable | Errors.SecretsRefused
  >();
  expectTypeOf<Effect.Services<typeof signed>>().toEqualTypeOf<MaySignWith | Secrets.Secrets>();

  // The name, the object and the algorithm are the literal types that were written.
  expectTypeOf(AppKey.name).toEqualTypeOf<"github/app-key">();
  expectTypeOf(AppKey.object).toEqualTypeOf<"secret:github/app-key">();
  expectTypeOf(AppKey.kind).toEqualTypeOf<"given">();
  expectTypeOf(AppKey.algorithm).toEqualTypeOf<Signature.RsaPkcs1v15>();
  expectTypeOf(AppKey.place).toEqualTypeOf<Store.Place>();
  expectTypeOf(Rotating.kind).toEqualTypeOf<"generated">();

  // A library asks for a kind of key: it takes the declared key, and its needs show the permission the key was declared with.
  const login = appLogin(AppKey, "1");

  expectTypeOf<Effect.Services<typeof login>>().toEqualTypeOf<MaySignWith | Secrets.Secrets>();
  expectTypeOf<Effect.Error<typeof login>>().toEqualTypeOf<
    Errors.SecretMissing | Errors.SecretsUnavailable | Errors.SecretsRefused
  >();

  // A guard that provides the proof key leaves the service.
  const guarded = login.pipe(Effect.provideService(MaySignWith, { object: AppKey.object }));

  expectTypeOf<Effect.Services<typeof guarded>>().toEqualTypeOf<Secrets.Secrets>();

  // A generated key asks for a library's kind of key too, and its rotate is a call that needs the proof key of its rotation.
  expectTypeOf(appLogin(Rotating, "1")).toExtend<
    Effect.Effect<unknown, unknown, MaySignWith | Secrets.Secrets>
  >();
  expectTypeOf<Effect.Services<typeof Rotating.rotate>>().toEqualTypeOf<
    MayRotate | Secrets.Secrets
  >();

  // The public keys are public: they need `Secrets` and no proof key.
  expectTypeOf<Effect.Services<typeof AppKey.publicKey>>().toEqualTypeOf<Secrets.Secrets>();
  expectTypeOf<Effect.Services<typeof AppKey.publicKeys>>().toEqualTypeOf<Secrets.Secrets>();
  expectTypeOf<Effect.Success<typeof AppKey.publicKey>>().toEqualTypeOf<
    typeof PublicKeys.PublicKey.Type
  >();
  expectTypeOf<Effect.Success<typeof AppKey.publicKeys>>().toEqualTypeOf<
    ReadonlyArray<typeof PublicKeys.PublicKey.Type>
  >();
  expectTypeOf<Effect.Error<typeof AppKey.publicKeys>>().toEqualTypeOf<Errors.SecretsUnavailable>();

  // No call gives a private key or a store.
  expectTypeOf<Effect.Success<typeof signed>>().not.toExtend<Signer.PrivateKey>();
  expectTypeOf<Effect.Success<typeof AppKey.publicKey>>().not.toExtend<Signer.PrivateKey>();
  expectTypeOf<Effect.Success<typeof AppKey.publicKeys>>().not.toExtend<
    ReadonlyArray<Signer.PrivateKey>
  >();
  expectTypeOf<Effect.Success<typeof signed>>().not.toExtend<Store.Any>();
  expectTypeOf<Effect.Success<typeof AppKey.publicKey>>().not.toExtend<Store.Any>();

  // An Ed25519 key, and a key whose algorithm is typed as the whole union, are no key where RSA is asked.
  // @ts-expect-error an Ed25519 key is no RSA key
  const edAsRsa = appLogin(EdKey, "1");
  // @ts-expect-error a key of either algorithm is no key of the one that is asked
  const unionAsRsa = appLogin(everyAlgorithm, "1");

  // Explicit type arguments that name Ed25519 over an RSA value do not compile.
  const wrongArgument = SigningKey.given<"github/wrong-key", Signature.Ed25519, MaySignWith>(
    "github/wrong-key",
    {
      // @ts-expect-error the algorithm is Ed25519 by the type argument, and the value is RSA
      algorithm: Signature.rsaPkcs1v15Sha256,
      sign: MaySignWith,
      place: "memory",
    },
  );

  // A place is required, and `undefined` is no place.
  // @ts-expect-error a key says the loosest place it accepts
  const noPlace = SigningKey.given("github/no-place", {
    algorithm: Signature.ed25519,
    sign: MaySignWith,
  });

  const undefinedPlace = SigningKey.given("github/undefined-place", {
    algorithm: Signature.ed25519,
    sign: MaySignWith,
    // @ts-expect-error `undefined` is none of the three places
    place: undefined,
  });

  const diskPlace = SigningKey.given("github/disk-place", {
    algorithm: Signature.ed25519,
    sign: MaySignWith,
    // @ts-expect-error a place is one of the three the glossary names
    place: "disk",
  });

  // A given key has no `generate`, no `rotate`, and is no generated key.
  // @ts-expect-error a given key has no generate
  const generate = AppKey.generate;
  // @ts-expect-error a given key has no rotate
  const rotate = AppKey.rotate;
  // @ts-expect-error a given key's kind is not generated
  const kind: "generated" = AppKey.kind;

  // `make` takes the proof key of the rotation, and it must be a proof key.
  const noRotate = SigningKey.make(
    "github/no-rotate",
    // @ts-expect-error a generated key names the permission to rotate it
    { algorithm: Signature.ed25519, sign: MaySignWith, place: "store" },
  );

  expectTypeOf([
    edAsRsa,
    unionAsRsa,
    wrongArgument,
    noPlace,
    undefinedPlace,
    diskPlace,
    generate,
    rotate,
    kind,
    noRotate,
  ]).toBeArray();
};

it("D2 type: a signing key's sign gives a Signed of its algorithm and fails SecretMissing or SecretsUnavailable and needs its proof key and Secrets, a library that asks for a kind of key sees the permission in its needs and the guard removes it, another algorithm and a place of none do not compile, and the public key calls need only Secrets and give no private key or store", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(keyTypes).toBeFunction();
});

// D9. Plant: drop the literal check from `given` (the `string` line compiles); check only `string extends N` (the union line compiles); check only that N is
// a union (the `string` line compiles); take a template type with a `string` hole as a literal (its line compiles); take `any` (its line compiles); drop
// it from `make` only (the `make` lines compile).
const nameTypes = (
  text: string,
  either: "github/app-key" | "github/other-key",
  holed: `github/${string}`,
) => {
  const options = { algorithm: Signature.ed25519, sign: MaySignWith, place: "store" } as const;
  const rotating = { ...options, rotate: MayRotate } as const;

  const written = SigningKey.given("github/app-key", options);
  const made = SigningKey.make("github/rotating-key", rotating);

  const WRITTEN = "github/app-key";
  const kept = SigningKey.given(WRITTEN, options);

  expectTypeOf(written.name).toEqualTypeOf<"github/app-key">();
  expectTypeOf(made.name).toEqualTypeOf<"github/rotating-key">();
  expectTypeOf(kept.name).toEqualTypeOf<"github/app-key">();

  // @ts-expect-error a name typed as plain text is not written in code
  const plain = SigningKey.given(text, options);
  // @ts-expect-error a name typed as one of two names is not one name
  const union = SigningKey.given(either, options);
  // @ts-expect-error a name with a hole of plain text in it is not written in code
  const holes = SigningKey.given(holed, options);
  // @ts-expect-error a name typed as `any` is not written in code
  const wild = SigningKey.given(Schema.decodeUnknownSync(Schema.Any)(text), options);
  // @ts-expect-error a name typed as plain text is not written in code, for a generated key too
  const plainMade = SigningKey.make(text, rotating);
  // @ts-expect-error a name typed as one of two names is not one name, for a generated key too
  const unionMade = SigningKey.make(either, rotating);
  // @ts-expect-error a name with a hole of plain text in it is not written in code, for a generated key too
  const holesMade = SigningKey.make(holed, rotating);
  // @ts-expect-error a name typed as `any` is not written in code, for a generated key too
  const wildMade = SigningKey.make(Schema.decodeUnknownSync(Schema.Any)(text), rotating);

  expectTypeOf([plain, union, holes, wild, plainMade, unionMade, holesMade, wildMade]).toBeArray();
};

it("D9 type: SigningKey.given and SigningKey.make take a name written as a literal, and a name typed as plain text, as a union of two names, as a template with a text hole, or as any does not compile", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(nameTypes).toBeFunction();
});
