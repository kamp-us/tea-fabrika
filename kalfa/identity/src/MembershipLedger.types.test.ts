// LG13, the /ledger entry point's types: the log needs exactly a RemoteLedger, the admission's layer needs nothing, and the admission's service is a
// LedgerAdmission whose admit answers a Result at once. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each
// `@ts-expect-error` below is a mistake the plan names, and it must stay a compile error. The helper holds the law's lines, and its `it` only names it.
import { expectTypeOf, it } from "@effect/vitest";
import type { EntryId, LedgerAdmission, RemoteLedger } from "@kalfa/ledger";
import { Effect, type Layer, type Result } from "effect";

import * as MembershipLedger from "./MembershipLedger.ts";
import type { MembershipLog } from "./MembershipLog.ts";
import type { Signed } from "./Signed.ts";

// LG13. Plant: `layer` asks for `Ledger` (no stub could give it); `admit` answers an `Effect`.
const ledgerTypes = (admit: LedgerAdmission.Admit) => {
  expectTypeOf(MembershipLedger.layer).toEqualTypeOf<
    Layer.Layer<MembershipLog, never, RemoteLedger>
  >();
  expectTypeOf(MembershipLedger.admission).toEqualTypeOf<Layer.Layer<MembershipLedger.Admission>>();
  expectTypeOf<
    MembershipLedger.Admission["Service"]
  >().toEqualTypeOf<LedgerAdmission.LedgerAdmission>();
  expectTypeOf<ReturnType<MembershipLedger.Admission["Service"]["admit"]>>().toEqualTypeOf<
    Result.Result<void, string>
  >();
  expectTypeOf<ReturnType<MembershipLedger.Admission["Service"]["admit"]>>().not.toExtend<
    Effect.Effect<unknown, unknown, unknown>
  >();
  expectTypeOf(MembershipLedger.entryId).toEqualTypeOf<(signed: Signed) => EntryId>();
  expectTypeOf<typeof MembershipLedger.STREAM>().toEqualTypeOf<"identity/membership">();

  const wrong: MembershipLedger.Admission["Service"] = {
    // @ts-expect-error an admission that answers an Effect is no admission
    admit: (entry, tx) => Effect.succeed(admit(entry, tx)),
  };

  return wrong;
};

it("LG13 type: the log needs exactly a RemoteLedger, the admission's layer needs nothing, and admit answers a Result, as the compiler checks them", () => {
  // type: the compiler is the generator; this only names the law under vitest.
  expectTypeOf(ledgerTypes).toBeFunction();
});
