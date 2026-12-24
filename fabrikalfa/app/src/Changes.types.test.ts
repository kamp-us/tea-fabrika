import { expectTypeOf, it } from "@effect/vitest";
import type * as changerequest from "@kalfa/fabrika/changerequest";
import type { AcceptedEdits, BranchHosts, ChangeHosts } from "@kalfa/os";
import type { Context, Effect, Scope } from "effect";

import type { installChanges } from "./Changes.ts";
import type { Found } from "./Packs.ts";

type Services = ReturnType<
  Effect.Success<ReturnType<typeof installChanges<Found, never, never>>>["services"]
>;

// Plants: return a host with the ports; take one inside `services`, so that whoever opens the runner must hold it.
it("A7 type: a runner gets the ports of `changerequest` and nothing else, and needs no host to get them", () => {
  expectTypeOf<Effect.Success<Services>>().toEqualTypeOf<
    Context.Context<changerequest.Publish | changerequest.Outcome | changerequest.Outside>
  >();
  expectTypeOf<Effect.Services<Services>>().toEqualTypeOf<Scope.Scope>();
});

// Plants: give `AcceptedEdits` a default inside the installer; hold back that the service is needed.
it("A7 type: the writer cannot be installed by a caller that does not say which accepted edits a sender may name", () => {
  type Needs = Effect.Services<ReturnType<typeof installChanges<Found, never, never>>>;
  expectTypeOf<Extract<Needs, AcceptedEdits>>().toEqualTypeOf<AcceptedEdits>();
  expectTypeOf<Extract<Needs, BranchHosts>>().toEqualTypeOf<BranchHosts>();
  expectTypeOf<Extract<Needs, ChangeHosts>>().toEqualTypeOf<ChangeHosts>();
});
