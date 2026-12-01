import { expectTypeOf, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Check, CodeHost, Errors, Read, RefRule, RepositoryPath, Settings, Write } from "./index.ts";
import * as MemoryHost from "./MemoryHost.ts";

const refRuleTypes = (
  repository: RepositoryPath.RepositoryPath,
  most: Settings.Most,
  rule: RefRule.RefRule,
  checks: Check.CheckSet,
  onlyCodeHost: CodeHost.CodeHost["Service"],
) => {
  const read = MemoryHost.refRules(repository, most);
  expectTypeOf(read).toEqualTypeOf<Effect.Effect<RefRule.RefRuleList, Errors.ReadError, MemoryHost.MemoryHost>>();
  expectTypeOf(rule.requiredChecks).toEqualTypeOf<ReadonlyArray<Check.CheckName>>();
  expectTypeOf(checks.tally(rule.requiredChecks)).toEqualTypeOf<Check.Tally>();
  expectTypeOf<Read.Name>().toEqualTypeOf<"changeRequest" | "changeRequests" | "reviews" | "checks" | "hostSettings">();
  expectTypeOf<keyof Read.Reads>().toEqualTypeOf<Read.Name>();
  expectTypeOf<keyof typeof Read.Read>().toEqualTypeOf<Read.Name | "prototype">();
  expectTypeOf<Extract<keyof typeof Write.Write, "refRules" | "putRefRule">>().toBeNever();
  return [
    // @ts-expect-error the public service cannot take the synthetic operation
    onlyCodeHost.get(read),
    // @ts-expect-error ref rules need a validated list limit
    MemoryHost.refRules(repository, 1),
  ];
};

it("RR6 and RR8 type: tally takes the names unchanged and ref rules require the memory service", () => {
  expectTypeOf(refRuleTypes).toBeFunction();
});
