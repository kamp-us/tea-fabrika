import { expectTypeOf, it } from "@effect/vitest";

import type { PostRow } from "./RoutingLedger.ts";
import type { Decision } from "./Send.ts";

it("M1 type: only receipt carries its inbox coordinates", () => {
  type Result = NonNullable<Extract<PostRow, { _tag: "posted" }>["mentions"]>[number]["result"];
  expectTypeOf<Result["_tag"]>().toEqualTypeOf<"waiting" | "received" | "refused">();
  expectTypeOf<Omit<Extract<Result, { _tag: "received" }>, "_tag">>().toEqualTypeOf<
    Omit<typeof Decision.cases.accepted.Type, "_tag">
  >();
  expectTypeOf<keyof Extract<Result, { _tag: "waiting" }>>().toEqualTypeOf<"_tag">();
});
