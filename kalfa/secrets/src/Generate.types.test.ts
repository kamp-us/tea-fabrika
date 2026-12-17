// A8, the types of generate and rotate: what each gives, fails with and needs, that a sign's proof does not open them, that a generated key holds its
// rotation's proof key out of sight, and that a given key has neither call. They are checked by the compiler (`tsc`, and the root `typecheck`), not by
// a test run: each `@ts-expect-error` below is a mistake the plan names, and it must stay a compile error. The helper holds the law's lines, and its
// `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect } from "effect";

import type * as Errors from "./Errors.ts";
import type * as PublicKeys from "./PublicKeys.ts";
import type * as Secrets from "./Secrets.ts";
import * as Signature from "./Signature.ts";
import type * as Signer from "./Signer.ts";
import * as SigningKey from "./SigningKey.ts";

class MaySignAs extends Context.Service<MaySignAs, { readonly object: string }>()(
  "@kalfa/secrets/types/MaySignAs",
) {}

class MayManage extends Context.Service<MayManage, { readonly object: string }>()(
  "@kalfa/secrets/types/MayManage",
) {}

// A8. Plant: type generate as needing the sign proof `I` (the needs lines fail); drop `SecretsRefused` from either (the error lines fail); give the success as the
// private key (the private-key lines fail); keep the proof key as a field named `rotate` (the call line fails); give a given key `generate` (its line compiles).
// The errors are caught by their tags, with `catchTags`, which the Effect language service asks for over two `catchTag`s.
const generatedTypes = () => {
  const ClientKey = SigningKey.make("identity/client", {
    algorithm: Signature.ed25519,
    sign: MaySignAs,
    rotate: MayManage,
    place: "memory",
  });

  const AppKey = SigningKey.given("github/app-key", {
    algorithm: Signature.rsaPkcs1v15Sha256,
    sign: MaySignAs,
    place: "memory",
  });

  // A generate gives only a public key, fails as the store and the ledger can, and needs the rotation's proof key and the service.
  expectTypeOf<Effect.Success<typeof ClientKey.generate>>().toEqualTypeOf<
    typeof PublicKeys.PublicKey.Type
  >();
  expectTypeOf<Effect.Error<typeof ClientKey.generate>>().toEqualTypeOf<
    Errors.NameTaken | Errors.StoreCannot | Errors.SecretsUnavailable | Errors.SecretsRefused
  >();
  expectTypeOf<Effect.Services<typeof ClientKey.generate>>().toEqualTypeOf<
    MayManage | Secrets.Secrets
  >();

  // A rotate gives only a public key, fails Missing where a generate fails Taken, and needs the same.
  expectTypeOf<Effect.Success<typeof ClientKey.rotate>>().toEqualTypeOf<
    typeof PublicKeys.PublicKey.Type
  >();
  expectTypeOf<Effect.Error<typeof ClientKey.rotate>>().toEqualTypeOf<
    Errors.SecretMissing | Errors.StoreCannot | Errors.SecretsUnavailable | Errors.SecretsRefused
  >();
  expectTypeOf<Effect.Services<typeof ClientKey.rotate>>().toEqualTypeOf<
    MayManage | Secrets.Secrets
  >();

  // The sign's proof alone does not open them: the rotation's proof key is still needed.
  const signProofOnly = ClientKey.generate.pipe(
    Effect.provideService(MaySignAs, { object: ClientKey.object }),
  );

  expectTypeOf<Effect.Services<typeof signProofOnly>>().toEqualTypeOf<
    MayManage | Secrets.Secrets
  >();

  const guarded = ClientKey.rotate.pipe(
    Effect.provideService(MayManage, { object: ClientKey.object }),
  );

  expectTypeOf<Effect.Services<typeof guarded>>().toEqualTypeOf<Secrets.Secrets>();

  // Nothing gives the private key, and the rotation's proof key is no field of the declaration.
  expectTypeOf<Effect.Success<typeof ClientKey.generate>>().not.toExtend<Signer.PrivateKey>();
  expectTypeOf<Effect.Success<typeof ClientKey.rotate>>().not.toExtend<Signer.PrivateKey>();
  expectTypeOf(ClientKey.rotate).not.toExtend<
    Context.Key<MayManage, { readonly object: string }>
  >();

  // The errors are caught by their tags.
  const handled = ClientKey.generate.pipe(
    Effect.catchTags({
      NameTaken: (error) => Effect.succeed(error.item),
      StoreCannot: (error) => Effect.succeed(error.reason),
    }),
  );

  expectTypeOf<Effect.Error<typeof handled>>().toEqualTypeOf<
    Errors.SecretsUnavailable | Errors.SecretsRefused
  >();

  // A given key has neither call.
  // @ts-expect-error a given key is not generated
  const generateGiven = AppKey.generate;
  // @ts-expect-error a given key is rotated by a person, in its store
  const rotateGiven = AppKey.rotate;

  expectTypeOf([generateGiven, rotateGiven]).toBeArray();
};

it("A8 type: generate and rotate give a public key, fail with their own errors and the ledger's refusal, need the rotation's proof key and Secrets, the sign's proof alone opens neither, no call gives the private key, the proof key is no field, and a given key has neither call", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(generatedTypes).toBeFunction();
});
