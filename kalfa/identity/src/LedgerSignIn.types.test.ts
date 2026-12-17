// T2's Identity half (ticket 2091): the sign-in `@kalfa/identity/ledger` gives fits the Ledger's `SignIn` as it is, so an app passes it to the Ledger's
// class; its check needs the RemoteLedger and nothing else; and its answer is a sender or one refusal. Identity imports no Transport and no Ledger
// transport type in its product files: this law is the one place the two meet, through a type-only import of `@kalfa/ledger/transport`. A type is one
// value: these are `type:` laws, checked by the compiler.
import { expectTypeOf, it } from "@effect/vitest";
import type { Ledger, RemoteLedger } from "@kalfa/ledger";
import type { SignIn } from "@kalfa/ledger/transport";
import type { Effect } from "effect";

import * as MembershipLedger from "./MembershipLedger.ts";
import type { Sender } from "./Sender.ts";
import type * as SignInModule from "./SignIn.ts";

type Fits = SignIn<
  typeof SignInModule.Challenge,
  typeof SignInModule.Proof,
  typeof MembershipLedger.LedgerAnswer
>;

// T2. Plant: let the check need `Ledger` (it no longer fits); answer a sender with a reason beside it on a refusal.
it("T2 type: Identity's signIn is assignable to the Ledger's SignIn with its own challenge, proof and answer; its check needs the RemoteLedger and nothing else and never fails; LedgerAnswer is SignedIn with a sender, or Refused with nothing", () => {
  // type: a type is one value; the compiler checks each line.
  expectTypeOf(MembershipLedger.signIn).toExtend<Fits>();
  expectTypeOf<
    Effect.Services<ReturnType<typeof MembershipLedger.signIn.check>>
  >().toEqualTypeOf<RemoteLedger>();
  expectTypeOf<
    Effect.Services<ReturnType<typeof MembershipLedger.signIn.check>>
  >().not.toExtend<Ledger>();
  expectTypeOf<
    Effect.Error<ReturnType<typeof MembershipLedger.signIn.check>>
  >().toEqualTypeOf<never>();
  expectTypeOf<MembershipLedger.LedgerAnswer>().toEqualTypeOf<
    { readonly _tag: "SignedIn"; readonly sender: Sender } | { readonly _tag: "Refused" }
  >();
});
