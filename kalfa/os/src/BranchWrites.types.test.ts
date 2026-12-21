import { expectTypeOf, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import type { Ledger } from "@kalfa/ledger";
import type { Effect } from "effect";

import type { BranchHosts, BranchWrites, CleanupHosts } from "./index.ts";

it("B8 type: a commit needs the host and Ledger", () => {
  type Bound = ReturnType<typeof BranchWrites.bind>;
  type Commit = ReturnType<Bound["commit"]>;
  expectTypeOf<keyof Bound>().toEqualTypeOf<"commit" | "cleanup">();
  expectTypeOf<Effect.Services<Commit>>().toEqualTypeOf<Ledger | BranchHosts>();
  expectTypeOf<Effect.Success<Commit>>().toEqualTypeOf<CommitId>();
});

it("D1 type: cleanup alone requires an explicit host", () => {
  type Bound = ReturnType<typeof BranchWrites.bind>;
  expectTypeOf<Effect.Services<ReturnType<Bound["cleanup"]>>>().toEqualTypeOf<
    Ledger | BranchHosts | CleanupHosts
  >();
  expectTypeOf<Effect.Services<ReturnType<Bound["commit"]>>>().toEqualTypeOf<
    Ledger | BranchHosts
  >();
});
