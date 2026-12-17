import { expectTypeOf, it } from "@effect/vitest";
import type { HostCommit } from "@kalfa/codehost";

import type { write } from "./HostCommit.ts";

it("type: a host commit writer needs a checked repository and throwaway branch", () => {
  type Input = Parameters<typeof write>[0];
  expectTypeOf<HostCommit.HostCommit["repository"]>().not.toExtend<Input["repository"]>();
  expectTypeOf<HostCommit.OnBranch["branch"]>().not.toExtend<Input["on"]["branch"]>();
});
