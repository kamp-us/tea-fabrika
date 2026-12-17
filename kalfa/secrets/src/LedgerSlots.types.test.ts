// L12, the types of `@kalfa/secrets/ledger` and of the core errors it brings (ticket 2107). They are checked by the compiler (`tsc`, and the root
// `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and it must stay a compile error. The helper holds the
// law's lines, and its `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import type { IdReused, RemoteLedger } from "@kalfa/ledger";
import { Effect, type Layer } from "effect";

import type * as Errors from "./Errors.ts";
import * as SecretsLedger from "./LedgerSlots.ts";
import type * as Name from "./Name.ts";
import type * as PublicKeys from "./PublicKeys.ts";
import type * as Recorder from "./Recorder.ts";
import type * as Secrets from "./Secrets.ts";

// L12. Plant: ask for `Ledger` in `layer`; add `SecretsRefused` to `publicKeys`; let `keeping` need `RemoteLedger`; type `connect` as failing.
const ledgerTypes = (use: Secrets.Use, sign: ReturnType<Secrets.Use["sign"]>) => {
  // Both slots on one RemoteLedger, and nothing else.
  expectTypeOf(SecretsLedger.layer).toEqualTypeOf<
    Layer.Layer<Recorder.Recorder | PublicKeys.PublicKeys, never, RemoteLedger>
  >();

  // The keeping slots need nothing until connect, and connect needs the RemoteLedger and never fails.
  expectTypeOf(SecretsLedger.keeping).toEqualTypeOf<
    Layer.Layer<Recorder.Recorder | PublicKeys.PublicKeys | SecretsLedger.Keeping>
  >();
  expectTypeOf<SecretsLedger.Keeping["Service"]["connect"]>().toEqualTypeOf<
    Effect.Effect<void, never, RemoteLedger>
  >();

  // A fetch and a sign may be refused by the ledger; the public keys are only read, so they are not.
  expectTypeOf<Effect.Error<ReturnType<typeof use.fetch>>>().toEqualTypeOf<
    Errors.SecretMissing | Errors.SecretsUnavailable | Errors.SecretsRefused
  >();
  expectTypeOf<Effect.Error<typeof sign>>().toEqualTypeOf<
    Errors.SecretMissing | Errors.SecretsUnavailable | Errors.SecretsRefused
  >();
  expectTypeOf<
    Effect.Error<ReturnType<typeof use.publicKeys>>
  >().toEqualTypeOf<Errors.SecretsUnavailable>();
  expectTypeOf<Effect.Error<ReturnType<typeof use.publicKey>>>().toEqualTypeOf<
    Errors.SecretMissing | Errors.SecretsUnavailable
  >();

  // A caller catches one reason by its tag, and the handler gets the Ledger's own class.
  const caught = sign.pipe(
    Effect.catchReason("SecretsRefused", "IdReused", (reason) => {
      expectTypeOf(reason).toEqualTypeOf<IdReused>();

      return Effect.succeed("reused" as const);
    }),
  );

  expectTypeOf<Effect.Success<typeof caught>>().toExtend<"reused" | object>();

  // @ts-expect-error a broken row is no refusal: it is a reason of SecretsUnavailable
  const wrongReason = sign.pipe(Effect.catchReason("SecretsRefused", "BadRow", () => Effect.void));
  const wrongParent = sign.pipe(
    // @ts-expect-error a refusal is no reason of SecretsUnavailable
    Effect.catchReason("SecretsUnavailable", "TooBig", () => Effect.void),
  );

  // The reasons are the Ledger's own classes, and the core's own failures beside them.
  expectTypeOf<Errors.SecretsRefused["reason"]["_tag"]>().toEqualTypeOf<
    "AdmissionRefused" | "TooBig" | "IdReused"
  >();
  expectTypeOf<Errors.SecretsUnavailable["reason"]["_tag"]>().toEqualTypeOf<
    "StoreFailed" | "RecordFailed" | "Unreachable" | "StorageFailed" | "BadRow"
  >();
  expectTypeOf([wrongReason, wrongParent]).toBeArray();
};

it("L12 type: the ledger slots need exactly the RemoteLedger, the keeping slots nothing until connect, a fetch and a sign may be refused and the public keys may not, and a refusal is caught by its reason", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(ledgerTypes).toBeFunction();
});

// L16. Plant: make `store` optional (`store?:`); put it last.
const keepTypes = () => {
  // A kept key comes with the store it came from, second, and never without it.
  expectTypeOf<Parameters<PublicKeys.PublicKeys["Service"]["keep"]>>().toEqualTypeOf<
    [typeof Name.SecretName.Type, typeof Name.StoreId.Type, typeof PublicKeys.PublicKey.Type]
  >();
};

it("L16 type: keep takes the name, the store the key came from, and the key, in that order, and the store is required", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(keepTypes).toBeFunction();
});
