import { expectTypeOf, it } from "@effect/vitest";
import type * as changerequest from "@kalfa/fabrika/changerequest";
import type { Context, Effect, Scope } from "effect";

import type { installChanges } from "./Changes.ts";

type Services = ReturnType<Effect.Success<ReturnType<typeof installChanges>>["services"]>;

// Plants: return a host with the ports; take one inside `services`, so that whoever opens the runner must hold it.
it("A7 type: a runner gets the ports of `changerequest` and nothing else, and needs no host to get them", () => {
  expectTypeOf<Effect.Success<Services>>().toEqualTypeOf<
    Context.Context<changerequest.Publish | changerequest.Outcome>
  >();
  expectTypeOf<Effect.Services<Services>>().toEqualTypeOf<Scope.Scope>();
});
