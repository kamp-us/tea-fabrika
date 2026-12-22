import { expectTypeOf, it } from "@effect/vitest";
import type { ProjectId } from "@kalfa/identity";
import type { EntryId } from "@kalfa/ledger";

import type { Approvable, Ask, Opened, Proof } from "./Approval.ts";

interface Offer extends Approvable {
  readonly name: string;
}
type Encoded = { readonly project: string; readonly request: string; readonly name: string };

// Plant: add `approved: true` to `Proof`, or give `kept` a readable address.
it("T1 type: decide receives a proof with a check and something to keep, and no yes or address to read", () => {
  expectTypeOf<Parameters<Ask<Offer, Encoded, number>["decide"]>>().toEqualTypeOf<[Proof<Offer>]>();
  expectTypeOf<keyof Proof<Offer>>().toEqualTypeOf<"check" | "kept">();
  expectTypeOf<Proof<Offer>["kept"]>().not.toExtend<{ readonly policy: unknown }>();
});

// Plant: add `policy` to `Ask`, or drop `project` from `Approvable`.
it("T2 type: a request holds no address, and its value always names its project and its own request", () => {
  expectTypeOf<keyof Ask<Offer, Encoded, number>>().toEqualTypeOf<
    "human" | "stream" | "id" | "schema" | "value" | "words" | "decide" | "result"
  >();
  expectTypeOf<Offer["project"]>().toEqualTypeOf<ProjectId>();
  expectTypeOf<Offer["request"]>().toEqualTypeOf<EntryId>();
  expectTypeOf<{ readonly name: string }>().not.toExtend<Parameters<typeof ask>[0]>();
  expectTypeOf<keyof Opened>().toEqualTypeOf<"link" | "code" | "until" | "added">();
});
declare const ask: <A extends Approvable>(value: A) => void;
