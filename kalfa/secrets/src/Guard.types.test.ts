// G1: a fetch behind the app's real Permissions guard, by type (ticket 2108). The guard adds `Denied` and `PermissionsUnavailable` to the
// errors and swaps the proof key for `RelationshipStore`; `provide` leaves only `Secrets`; another class's guard leaves the key; a
// guard's object is a secret. A store that cannot answer is checked here by type: making one at run time needs a Ledger failure, and
// Permissions' own laws prove a guard over it never runs the step. The compiler checks this file (`tsc`, and the root `typecheck`), and
// it also runs under vitest by path: the helper holds the law's lines and the `it` only names it.
import { expectTypeOf, it } from "@effect/vitest";
import type { Denied, PermissionsUnavailable, Proof, RelationshipStore } from "@kalfa/permissions";
import type { Effect, Redacted } from "effect";

import type * as Errors from "./Errors.ts";
import { MayFetchSecret, MayListSecret } from "./Guard.test-support.ts";
import * as Secret from "./Secret.ts";
import type * as Secrets from "./Secrets.ts";

// G1. Plant: leave `SecretsRefused` out of `Secret`'s error type; in `kalfa/permissions/src/Proof.ts` rename `object` to `target` (`Secret.make(..., { fetch: MayFetchSecret })` stops
// compiling, decision 0057); in `Secret.ts` drop `I` from the needs (the "another class" line is red); in `Permission.ts` type `guard`'s
// needs with `R` in place of `Exclude<R, Self>` (the services line is red).
const guardTypes = () => {
  const TurnKey = Secret.make("transport/turn-key", { fetch: MayFetchSecret });

  expectTypeOf<Effect.Services<typeof TurnKey>>().toEqualTypeOf<MayFetchSecret | Secrets.Secrets>();

  const guarded = TurnKey.pipe(MayFetchSecret.guard("person:ann", TurnKey.object));

  expectTypeOf<Effect.Success<typeof guarded>>().toEqualTypeOf<Redacted.Redacted<string>>();
  expectTypeOf<Effect.Error<typeof guarded>>().toEqualTypeOf<
    | Errors.SecretMissing
    | Errors.SecretsUnavailable
    | Errors.SecretsRefused
    | Denied
    | PermissionsUnavailable
  >();
  expectTypeOf<Effect.Services<typeof guarded>>().toEqualTypeOf<
    Secrets.Secrets | RelationshipStore
  >();

  const provided = (proof: Proof<MayFetchSecret>) => TurnKey.pipe(MayFetchSecret.provide(proof));

  expectTypeOf<Effect.Services<ReturnType<typeof provided>>>().toEqualTypeOf<Secrets.Secrets>();
  expectTypeOf<Effect.Error<ReturnType<typeof provided>>>().toEqualTypeOf<
    Errors.SecretMissing | Errors.SecretsUnavailable | Errors.SecretsRefused
  >();

  // A guard of another permission class leaves the proof key in the needs.
  const wrong = TurnKey.pipe(MayListSecret.guard("person:ann", TurnKey.object));

  expectTypeOf<Effect.Services<typeof wrong>>().toEqualTypeOf<
    MayFetchSecret | Secrets.Secrets | RelationshipStore
  >();

  const onAPerson = TurnKey.pipe(
    // @ts-expect-error the object of a fetch guard is a secret, never a person
    MayFetchSecret.guard("person:ann", "person:bob"),
  );

  expectTypeOf(onAPerson).not.toBeAny();
};

it("G1 type: a guarded fetch gains Denied and PermissionsUnavailable and needs RelationshipStore in place of the proof key, provide leaves only Secrets, another class's guard leaves the key, and a guard's object is a secret", () => {
  expectTypeOf(guardTypes).toBeFunction();
});
