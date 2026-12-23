import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";

import type { approvals } from "./Approval.ts";
import type { restarting } from "./RestartOffer.ts";

// Plant: make the service optional.
it("M15 type: nothing can take a restart without the service that checks a passkey", () => {
  type Needs = Parameters<typeof restarting>[2];
  type Service = Effect.Success<ReturnType<typeof approvals>>["service"];
  expectTypeOf<Needs["service"]>().toEqualTypeOf<Service>();
  expectTypeOf<Omit<Needs, "service">>().not.toExtend<Needs>();
  expectTypeOf<{
    readonly ledger: Needs["ledger"];
    readonly service: undefined;
  }>().not.toExtend<Needs>();
});
