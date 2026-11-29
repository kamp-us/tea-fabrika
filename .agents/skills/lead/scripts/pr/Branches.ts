// Branches: the git questions the merge paths ask of a checkout. This file is the contract only (a service file holds only
// its contract, and each layer is its own file): `BranchesGit.layer` asks real git, `BranchesTest.layer` answers from a model in
// memory. Today's lead tooling, run on our own laptop; it is not product.
import { Context, Schema } from "effect";
import type { Effect } from "effect";

/** A git call failed, so the check cannot tell; it never reads a failure as "nothing there". */
export class BranchesError extends Schema.TaggedError<BranchesError, { readonly brand: unique symbol }>()(
  "BranchesError",
  {
    /** The git subcommand, such as `rev-list`. */
    command: Schema.String,
    reason: Schema.String,
  },
) {}

export class Branches extends Context.Service<
  Branches,
  {
    /** Takes origin's branches as they are now, so a deleted one is gone from the list. */
    readonly refresh: Effect.Effect<void, BranchesError>;
    /** How many commits origin/main holds that `tip` does not: 0 when `tip` holds main's head. */
    readonly behind: (tip: string) => Effect.Effect<number, BranchesError>;
  }
>()("lead/pr/Branches") {}
