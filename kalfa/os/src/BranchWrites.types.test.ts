import { expectTypeOf, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import type { Ledger } from "@kalfa/ledger";
import type { Effect } from "effect";

import type { BranchHosts, BranchWrites } from "./index.ts";

it("B8 type: the bound operation only commits and needs the host and Ledger", () => {
  type Bound = ReturnType<typeof BranchWrites.bind>;
  type Commit = ReturnType<Bound["commit"]>;
  expectTypeOf<keyof Bound>().toEqualTypeOf<"commit">();
  expectTypeOf<Effect.Services<Commit>>().toEqualTypeOf<Ledger | BranchHosts>();
  expectTypeOf<Effect.Success<Commit>>().toEqualTypeOf<CommitId>();
});
